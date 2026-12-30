/**
 * Long-term memory in one SQLite file.
 *
 * Facts belong to an owner, one per user id the integration sends. A fact that
 * was replaced is hidden and kept for a while, so a wrong correction can be put
 * right. A fact the user asked to forget is deleted at once, with its earlier
 * versions (`deleteFact`), or hidden for as long as a replaced one when it should
 * be possible to put it back (`hideFact`).
 */

import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { givesSecret } from "../llm/log-input.js";
import { factKey } from "./fact-resolution.js";
import { selectFacts } from "./fact-selection.js";
import type { FactSource, IMemoryStore } from "./interface.js";
import type { ExtractedFact, Fact, FactCategory, ReplacedFact } from "./types.js";

/** How long a replaced or hidden fact stays in the file. */
export const REPLACED_FACT_DAYS = 30;

/** How long to remember what left; longer than any turn and its learning take. */
const DEPARTURE_MS = 60 * 60 * 1000;

const SCHEMA_VERSION = 1;
const IMPORT_KEY = "shodh_import";
const HOUSEHOLD_KEY = "household";
const DEFAULT_CONFIDENCE = 0.8;

const SCHEMA = `
  CREATE TABLE owners (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE facts (
    id TEXT PRIMARY KEY,
    owner INTEGER NOT NULL REFERENCES owners(id),
    content TEXT NOT NULL,
    key TEXT NOT NULL,
    category TEXT NOT NULL,
    confidence REAL NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    confirmed_at TEXT NOT NULL,
    replaced_by TEXT,
    replaced_at TEXT
  );
  -- One live copy of a fact per owner. Replaced ones may repeat: 22, then 20, then 22 again.
  CREATE UNIQUE INDEX facts_live ON facts(owner, key) WHERE replaced_at IS NULL;
  CREATE INDEX facts_replaced_by ON facts(replaced_by) WHERE replaced_by IS NOT NULL;
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/** A fact read from the store used before this one. */
export interface ImportedFact {
  userId: string;
  content: string;
  category: FactCategory;
  confidence: number;
  createdAt: Date;
}

export interface ImportRecord {
  /** When, as an ISO date. */
  at: string;
  users: number;
  facts: number;
  /** Facts that said the same as another one and were folded into it. */
  duplicates: number;
  /** Someone chose to start without the earlier memories, which could not be read. */
  startedFresh?: true;
}

/** The memory the integration uses for the whole house, as it last said. */
export interface Household {
  userId: string;
  /** Off: each Home Assistant user who chats has a memory of their own as well. */
  sharedMemory: boolean;
}

interface FactRow {
  id: string;
  content: string;
  category: FactCategory;
  confidence: number;
  created_at: string;
  confirmed_at: string;
}

interface NewRow {
  content: string;
  category: FactCategory;
  confidence: number;
  source: FactSource;
  createdAt: string;
}

/** Something that left the memory; no content means all of it changed. */
interface Departure {
  mark: number;
  at: number;
  userId?: string;
  content?: string;
}

/** Replaced facts from before this time have expired. */
const expiryCutoff = (): string => new Date(Date.now() - REPLACED_FACT_DAYS * 24 * 60 * 60 * 1000).toISOString();

export class SqliteMemoryStore implements IMemoryStore {
  /**
   * Set while memories from an earlier version are still waiting to be moved
   * here. Chat goes on without memories, and everything else is refused: a fact
   * learned or deleted now would be undone when the old ones arrive.
   */
  importPending = false;
  /** Called after a memory was cleared, to remove copies kept elsewhere. */
  onCleared?: () => void | Promise<void>;

  private db: Database.Database;
  private departures: Departure[] = [];
  private lastMark = 0;
  private imported: (() => void)[] = [];

  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file);
    // No WAL: between writes everything is in one file, so a backup of that file
    // is complete, and a forgotten fact doesn't linger in a second one.
    this.db.pragma("journal_mode = DELETE");
    this.db.pragma("foreign_keys = ON");
    // Overwrite deleted facts in the file instead of only unlinking them.
    this.db.pragma("secure_delete = ON");
    const version = this.db.pragma("user_version", { simple: true }) as number;
    if (version > SCHEMA_VERSION) {
      this.db.close();
      throw new Error(`${file} was written by a newer version of Nives. Update Nives to use it.`);
    }
    if (version === 0) {
      this.db.transaction(() => {
        this.db.exec(SCHEMA);
        this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
      })();
    }
    // Added in 2.15. An older version reads the file as before and takes such a
    // fact for a replaced one, so the schema version, which it refuses, stays.
    const columns = this.db.pragma("table_info(facts)") as { name: string }[];
    if (!columns.some((column) => column.name === "forgotten")) {
      this.db.exec("ALTER TABLE facts ADD COLUMN forgotten INTEGER NOT NULL DEFAULT 0");
    }
  }

  async getFacts(userId: string): Promise<Fact[]> {
    this.refuseWhilePending();
    const rows = this.db
      .prepare(
        `SELECT f.* FROM facts f JOIN owners o ON o.id = f.owner
         WHERE o.user_id = ? AND f.replaced_at IS NULL ORDER BY f.created_at, f.rowid`
      )
      .all(userId) as FactRow[];
    return rows.map((row) => ({
      id: row.id,
      userId,
      content: row.content,
      category: row.category,
      confidence: row.confidence,
      createdAt: new Date(row.created_at),
      confirmedAt: new Date(row.confirmed_at),
    }));
  }

  async getFactsWithinTokenLimit(userId: string, maxTokens: number, message: string): Promise<Fact[]> {
    if (this.importPending) return [];
    // A code or password saved before Nives stopped saving them stays out: what
    // the model reads, it can repeat to whoever is talking to it.
    const facts = (await this.getFacts(userId)).filter((fact) => !givesSecret(fact.content));
    return selectFacts(facts, maxTokens, message);
  }

  async addFacts(userId: string, facts: ExtractedFact[], source: FactSource = "learned"): Promise<string[]> {
    this.refuseWhilePending();
    if (facts.length === 0) return [];
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const owner = this.ownerOf(userId);
      // A replacement that said what another fact already said is not linked to
      // that one: putting the old one back or forgetting it must leave it alone.
      const hide = this.db.prepare(
        `UPDATE facts SET replaced_by = @by, replaced_at = @now, forgotten = 0
         WHERE id = @old AND id <> @id AND owner = @owner AND replaced_at IS NULL`
      );
      return facts.map((fact) => {
        const { id, isNew } = this.put(owner, {
          content: fact.content,
          category: fact.category,
          confidence: fact.confidence ?? DEFAULT_CONFIDENCE,
          source,
          createdAt: now,
        });
        for (const old of fact.replaces ?? []) hide.run({ id, by: isNew ? id : null, old, owner, now });
        return id;
      });
    })();
  }

  async addFactIfNew(userId: string, content: string, category: FactCategory): Promise<string | null> {
    this.refuseWhilePending();
    const { id, isNew } = this.db.transaction(() =>
      this.put(this.ownerOf(userId), {
        content,
        category,
        confidence: DEFAULT_CONFIDENCE,
        source: "typed",
        createdAt: new Date().toISOString(),
      })
    )();
    return isNew ? id : null;
  }

  async deleteFact(userId: string, factId: string): Promise<boolean> {
    this.refuseWhilePending();
    return this.db.transaction(() => {
      // Also one that was hidden since it was looked up, and every copy of what it
      // said, in use or not: it was to go for good.
      const fact = this.db
        .prepare(
          `SELECT f.owner, f.key FROM facts f JOIN owners o ON o.id = f.owner
           WHERE o.user_id = ? AND f.id = ?`
        )
        .get(userId, factId) as { owner: number; key: string } | undefined;
      if (!fact) return false;
      const copies = this.db.prepare("SELECT id FROM facts WHERE owner = ? AND key = ?").pluck();
      this.deleteWithHistory(userId, fact.owner, copies.all(fact.owner, fact.key) as string[]);
      return true;
    })();
  }

  async hideFact(userId: string, factId: string): Promise<boolean> {
    this.refuseWhilePending();
    const gone = this.db.transaction(() => {
      if (!this.liveFact(userId, factId)) return [];
      this.db
        .prepare("UPDATE facts SET replaced_by = NULL, replaced_at = ?, forgotten = 1 WHERE id = ?")
        .run(new Date().toISOString(), factId);
      // Its earlier versions stay as they are, but may not be learned back either.
      const versions = this.db
        .prepare(
          `WITH RECURSIVE gone(id) AS (
             SELECT ?
             UNION
             SELECT f.id FROM facts f JOIN gone ON f.replaced_by = gone.id
           )
           SELECT f.id, f.content FROM facts f JOIN gone ON gone.id = f.id`
        )
        .all(factId) as { id: string; content: string }[];
      // A code can't be put back, so it isn't kept either.
      for (const { id, content } of versions) if (givesSecret(content)) this.takeOut(id);
      return versions.map(({ content }) => content);
    })();
    for (const content of gone) this.noteDeparture({ userId, content });
    return gone.length > 0;
  }

  async deleteReplaced(userId: string, content: string): Promise<void> {
    this.refuseWhilePending();
    this.db.transaction(() => {
      const owner = this.ownerOf(userId);
      this.deleteWithHistory(userId, owner, this.replacedIds(owner, factKey(content)));
    })();
  }

  async clearUserFacts(userId: string): Promise<number> {
    this.refuseWhilePending();
    const count = (await this.getFacts(userId)).length;
    this.db
      .prepare("DELETE FROM facts WHERE owner = (SELECT id FROM owners WHERE user_id = ?)")
      .run(userId);
    this.noteDeparture({ userId });
    await this.onCleared?.();
    return count;
  }

  /** The replaced and forgotten facts still kept, the most recent first. */
  async getReplaced(userId: string): Promise<ReplacedFact[]> {
    this.refuseWhilePending();
    const rows = this.db
      .prepare(
        `SELECT f.id, f.content, f.category, f.replaced_by, f.replaced_at, f.forgotten
         FROM facts f JOIN owners o ON o.id = f.owner
         WHERE o.user_id = ? ORDER BY f.replaced_at DESC, f.rowid DESC`
      )
      .all(userId) as {
      id: string;
      content: string;
      category: FactCategory;
      replaced_by: string | null;
      replaced_at: string | null;
      forgotten: number;
    }[];
    const byId = new Map(rows.map((row) => [row.id, row]));
    // Corrected more than once: name the fact in use now, at the end of the chain.
    const current = (row: (typeof rows)[number]): (typeof rows)[number] | undefined => {
      const seen = new Set<string>();
      let next = row.replaced_by;
      while (next !== null && !seen.has(next)) {
        seen.add(next);
        const step = byId.get(next);
        if (!step) return undefined;
        if (step.replaced_at === null) return step;
        next = step.replaced_by;
      }
      return undefined;
    };
    // Past its time a replaced fact is gone, even before the cleanup job removes it.
    const kept = expiryCutoff();
    return rows
      .filter((row) => row.replaced_at !== null && row.replaced_at >= kept)
      .map((row) => {
        const replacedBy = current(row);
        return {
          id: row.id,
          content: row.content,
          category: row.category,
          replacedAt: new Date(row.replaced_at!),
          forgotten: row.forgotten === 1,
          ...(replacedBy === undefined ? {} : { replacedBy: replacedBy.content, replacedById: replacedBy.id }),
        };
      });
  }

  /**
   * Change what a fact says. The old wording is kept, hidden, like any replaced
   * fact, unless only case, spacing or a full stop changed. Returns the id of the
   * fact that says it now, or null if there is no such fact.
   */
  async correctFact(userId: string, factId: string, content: string): Promise<string | null> {
    this.refuseWhilePending();
    const now = new Date().toISOString();
    const result = this.db.transaction(() => {
      const fact = this.liveFact(userId, factId);
      if (!fact) return null;
      if (factKey(content) === fact.key) {
        this.db.prepare("UPDATE facts SET content = ?, confirmed_at = ? WHERE id = ?").run(content, now, factId);
        return { id: factId };
      }
      const { id, isNew } = this.put(fact.owner, {
        content,
        category: fact.category,
        confidence: fact.confidence,
        source: "typed",
        createdAt: now,
      });
      // Landed on a fact that was already there: not linked, as in addFacts.
      this.db
        .prepare("UPDATE facts SET replaced_by = ?, replaced_at = ?, forgotten = 0 WHERE id = ?")
        .run(isNew ? id : null, now, factId);
      return { id, gone: fact.content };
    })();
    if (result?.gone !== undefined) this.noteDeparture({ userId, content: result.gone });
    return result?.id ?? null;
  }

  /**
   * Put a replaced or forgotten fact back, hiding what stands in its place now.
   * False if it isn't kept any more, or the same fact is already back.
   */
  async restoreFact(userId: string, factId: string): Promise<boolean> {
    this.refuseWhilePending();
    const now = new Date().toISOString();
    const result = this.db.transaction(() => {
      const fact = this.db
        .prepare(
          `SELECT f.owner, f.key, f.replaced_by FROM facts f JOIN owners o ON o.id = f.owner
           WHERE o.user_id = ? AND f.id = ? AND f.replaced_at >= ?`
        )
        .get(userId, factId, expiryCutoff()) as
        | { owner: number; key: string; replaced_by: string | null }
        | undefined;
      if (!fact) return null;
      const same = this.db
        .prepare("SELECT 1 FROM facts WHERE owner = ? AND key = ? AND replaced_at IS NULL")
        .get(fact.owner, fact.key);
      if (same) return null;
      return { gone: this.bringBack(fact.owner, factId, fact.replaced_by, now) };
    })();
    if (!result) return false;
    if (result.gone !== undefined) this.noteDeparture({ userId, content: result.gone });
    return true;
  }

  /**
   * Delete one hidden fact now. A forgotten one goes with its earlier versions,
   * like one that is deleted as it is forgotten. Of a replaced one nothing else
   * goes: what it had replaced is passed on to what replaced it. False if it
   * isn't kept any more.
   */
  async deleteReplacedFact(userId: string, factId: string): Promise<boolean> {
    this.refuseWhilePending();
    return this.db.transaction(() => {
      const fact = this.db
        .prepare(
          `SELECT f.owner, f.content, f.forgotten FROM facts f JOIN owners o ON o.id = f.owner
           WHERE o.user_id = ? AND f.id = ? AND f.replaced_at >= ?`
        )
        .get(userId, factId, expiryCutoff()) as
        | { owner: number; content: string; forgotten: number }
        | undefined;
      if (!fact) return false;
      if (fact.forgotten === 1) {
        this.deleteWithHistory(userId, fact.owner, [factId]);
      } else {
        this.takeOut(factId);
        this.noteDeparture({ userId, content: fact.content });
      }
      return true;
    })();
  }

  /** The household memory, as the integration last reported it; null until it has. */
  household(): Household | null {
    const value = this.db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(HOUSEHOLD_KEY);
    return typeof value === "string" ? (JSON.parse(value) as Household) : null;
  }

  setHousehold(household: Household): void {
    this.db
      .prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
      .run(HOUSEHOLD_KEY, JSON.stringify({ userId: household.userId, sharedMemory: household.sharedMemory }));
  }

  async listUsers(): Promise<string[]> {
    this.refuseWhilePending();
    return this.db
      .prepare(
        `SELECT user_id FROM owners o
         WHERE EXISTS (SELECT 1 FROM facts WHERE owner = o.id AND replaced_at IS NULL) ORDER BY id`
      )
      .pluck()
      .all() as string[];
  }

  async removeExpired(): Promise<number> {
    return this.db.prepare("DELETE FROM facts WHERE replaced_at < ?").run(expiryCutoff()).changes;
  }

  mark(): number {
    return this.lastMark;
  }

  goneSince(userId: string, mark: number): string[] | null {
    if (this.importPending) return null;
    const gone = this.departures.filter((d) => d.mark > mark && (d.userId ?? userId) === userId);
    if (gone.some((d) => d.content === undefined)) return null;
    return gone.map((d) => d.content!);
  }

  /** The import from the earlier store, or null if it has not happened. */
  importRecord(): ImportRecord | null {
    const value = this.db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(IMPORT_KEY);
    return typeof value === "string" ? (JSON.parse(value) as ImportRecord) : null;
  }

  /**
   * Take over the memories of an earlier version. The facts and the record that
   * it happened are written together, so an interrupted import leaves nothing
   * behind and can simply run again.
   */
  importFacts(facts: ImportedFact[], startedFresh = false): ImportRecord {
    const record = this.db.transaction(() => {
      if (this.importRecord()) throw new Error("The earlier memories were already imported");
      const users = new Set<string>();
      let added = 0;
      for (const fact of [...facts].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
        users.add(fact.userId);
        const { isNew } = this.put(this.ownerOf(fact.userId), {
          content: fact.content,
          category: fact.category,
          confidence: fact.confidence,
          source: "migrated",
          createdAt: fact.createdAt.toISOString(),
        });
        if (isNew) added++;
      }
      const done: ImportRecord = {
        at: new Date().toISOString(),
        users: users.size,
        facts: added,
        duplicates: facts.length - added,
        ...(startedFresh ? { startedFresh: true as const } : {}),
      };
      this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run(IMPORT_KEY, JSON.stringify(done));
      return done;
    })();
    this.importPending = false;
    this.noteDeparture({});
    this.imported.forEach((run) => run());
    this.imported = [];
    return record;
  }

  close(): void {
    this.db.close();
  }

  /** Resolves once memories from an earlier version are here; at once if there are none to wait for. */
  whenImported(): Promise<void> {
    if (!this.importPending) return Promise.resolve();
    return new Promise((resolve) => this.imported.push(resolve));
  }

  private noteDeparture(what: Pick<Departure, "userId" | "content">): void {
    const now = Date.now();
    this.departures = this.departures.filter((d) => now - d.at < DEPARTURE_MS);
    this.departures.push({ mark: ++this.lastMark, at: now, ...what });
  }

  private refuseWhilePending(): void {
    if (this.importPending) {
      throw new Error("Your earlier memories have not been moved to the new memory yet, so it can't be used");
    }
  }

  private liveFact(
    userId: string,
    factId: string
  ): { owner: number; key: string; content: string; category: FactCategory; confidence: number } | undefined {
    return this.db
      .prepare(
        `SELECT f.owner, f.key, f.content, f.category, f.confidence FROM facts f JOIN owners o ON o.id = f.owner
         WHERE o.user_id = ? AND f.id = ? AND f.replaced_at IS NULL`
      )
      .get(userId, factId) as
      | { owner: number; key: string; content: string; category: FactCategory; confidence: number }
      | undefined;
  }

  private ownerOf(userId: string): number {
    this.db
      .prepare("INSERT INTO owners (user_id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .run(userId, new Date().toISOString());
    return this.db.prepare("SELECT id FROM owners WHERE user_id = ?").pluck().get(userId) as number;
  }

  /**
   * Put a hidden fact back in use. What stood in its place, at the end of the
   * chain of corrections, is hidden behind it; returns that one's text if it was
   * in use until now.
   */
  private bringBack(owner: number, id: string, replacedBy: string | null, now: string): string | undefined {
    const step = this.db.prepare("SELECT id, content, replaced_by, replaced_at FROM facts WHERE id = ? AND owner = ?");
    const seen = new Set<string>();
    let next = replacedBy;
    let last: { id: string; content: string; replaced_by: string | null; replaced_at: string | null } | undefined;
    while (next !== null && !seen.has(next)) {
      seen.add(next);
      const row = step.get(next, owner) as typeof last;
      if (!row) break;
      last = row;
      if (row.replaced_at === null) break;
      next = row.replaced_by;
    }
    if (last) {
      // Also when it is hidden already, because it was forgotten: putting that one
      // back later has to hide this one again, or both versions would be in use.
      this.db
        .prepare(
          "UPDATE facts SET replaced_by = ?, replaced_at = coalesce(replaced_at, ?), forgotten = 0 WHERE id = ?"
        )
        .run(id, now, last.id);
    }
    this.db
      .prepare("UPDATE facts SET replaced_by = NULL, replaced_at = NULL, forgotten = 0, confirmed_at = ? WHERE id = ?")
      .run(now, id);
    return last?.replaced_at === null ? last.content : undefined;
  }

  /**
   * The hidden fact to bring back when this is told again: one that was
   * forgotten, or an earlier version of one. A new copy would stand beside that
   * chain, and putting something from it back would leave both in use.
   */
  private forgottenCopy(owner: number, key: string): { id: string; replaced_by: string | null } | undefined {
    return this.db
      .prepare(
        `WITH RECURSIVE chain(start, id) AS (
           SELECT id, id FROM facts WHERE owner = @owner AND key = @key AND replaced_at >= @kept
           UNION
           SELECT chain.start, f.replaced_by FROM chain JOIN facts f ON f.id = chain.id
           WHERE f.replaced_by IS NOT NULL
         )
         SELECT f.id, f.replaced_by
         FROM chain JOIN facts last ON last.id = chain.id JOIN facts f ON f.id = chain.start
         WHERE last.forgotten = 1
         ORDER BY f.id = last.id DESC, f.replaced_at DESC LIMIT 1`
      )
      .get({ owner, key, kept: expiryCutoff() }) as { id: string; replaced_by: string | null } | undefined;
  }

  /**
   * Store a fact, or confirm the live one that says the same. One that was
   * forgotten and is still kept comes back; that counts as new.
   */
  private put(owner: number, row: NewRow): { id: string; isNew: boolean } {
    const key = factKey(row.content);
    const existing = this.db
      .prepare("SELECT id FROM facts WHERE owner = ? AND key = ? AND replaced_at IS NULL")
      .pluck()
      .get(owner, key) as string | undefined;
    if (existing) {
      this.db.prepare("UPDATE facts SET confirmed_at = ? WHERE id = ?").run(row.createdAt, existing);
      return { id: existing, isNew: false };
    }
    const forgotten = this.forgottenCopy(owner, key);
    if (forgotten) {
      this.bringBack(owner, forgotten.id, forgotten.replaced_by, row.createdAt);
      return { id: forgotten.id, isNew: true };
    }
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO facts (id, owner, content, key, category, confidence, source, created_at, confirmed_at)
         VALUES (@id, @owner, @content, @key, @category, @confidence, @source, @createdAt, @createdAt)`
      )
      .run({ id, owner, key, ...row });
    return { id, isNew: true };
  }

  private replacedIds(owner: number, key: string): string[] {
    return this.db
      .prepare("SELECT id FROM facts WHERE owner = ? AND key = ? AND replaced_at IS NOT NULL")
      .pluck()
      .all(owner, key) as string[];
  }

  /** Delete one version from a chain of corrections; what it had replaced is passed on to what replaced it. */
  private takeOut(id: string): void {
    this.db
      .prepare("UPDATE facts SET replaced_by = (SELECT replaced_by FROM facts WHERE id = @id) WHERE replaced_by = @id")
      .run({ id });
    this.db.prepare("DELETE FROM facts WHERE id = ?").run(id);
  }

  /** Delete facts and, back through every correction, what they replaced. */
  private deleteWithHistory(userId: string, owner: number, ids: string[]): void {
    const gone = this.db
      .prepare(
        `WITH RECURSIVE gone(id) AS (
           SELECT value FROM json_each(?)
           UNION
           SELECT f.id FROM facts f JOIN gone ON f.replaced_by = gone.id
         )
         DELETE FROM facts WHERE owner = ? AND id IN (SELECT id FROM gone) RETURNING content`
      )
      .pluck()
      .all(JSON.stringify(ids), owner) as string[];
    for (const content of gone) this.noteDeparture({ userId, content });
  }
}
