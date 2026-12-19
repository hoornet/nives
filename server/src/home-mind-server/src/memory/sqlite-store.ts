/**
 * Long-term memory in one SQLite file.
 *
 * Facts belong to an owner, one per user id the integration sends. A fact that
 * was replaced is hidden and kept for a while, so a wrong correction can be put
 * right; a fact the user asked to forget is deleted at once, with its earlier
 * versions.
 */

import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { factKey } from "./fact-resolution.js";
import { selectFacts } from "./fact-selection.js";
import type { FactSource, IMemoryStore } from "./interface.js";
import type { ExtractedFact, Fact, FactCategory } from "./types.js";

/** How long a replaced fact stays in the file, hidden. */
export const REPLACED_FACT_DAYS = 30;

/** How long to remember what left; longer than any turn and its learning take. */
const DEPARTURE_MS = 60 * 60 * 1000;

const SCHEMA_VERSION = 1;
const IMPORT_KEY = "shodh_import";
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
    return selectFacts(await this.getFacts(userId), maxTokens, message);
  }

  async addFacts(userId: string, facts: ExtractedFact[], source: FactSource = "learned"): Promise<string[]> {
    this.refuseWhilePending();
    if (facts.length === 0) return [];
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const owner = this.ownerOf(userId);
      const hide = this.db.prepare(
        `UPDATE facts SET replaced_by = @id, replaced_at = @now
         WHERE id = @old AND id <> @id AND owner = @owner AND replaced_at IS NULL`
      );
      return facts.map((fact) => {
        const { id } = this.put(owner, {
          content: fact.content,
          category: fact.category,
          confidence: fact.confidence ?? DEFAULT_CONFIDENCE,
          source,
          createdAt: now,
        });
        for (const old of fact.replaces ?? []) hide.run({ id, old, owner, now });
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
      const fact = this.db
        .prepare(
          `SELECT f.owner, f.key FROM facts f JOIN owners o ON o.id = f.owner
           WHERE o.user_id = ? AND f.id = ? AND f.replaced_at IS NULL`
        )
        .get(userId, factId) as { owner: number; key: string } | undefined;
      if (!fact) return false;
      this.deleteWithHistory(userId, fact.owner, [factId, ...this.replacedIds(fact.owner, fact.key)]);
      return true;
    })();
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
    const before = new Date(Date.now() - REPLACED_FACT_DAYS * 24 * 60 * 60 * 1000).toISOString();
    return this.db.prepare("DELETE FROM facts WHERE replaced_at < ?").run(before).changes;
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
  importFacts(facts: ImportedFact[]): ImportRecord {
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

  private ownerOf(userId: string): number {
    this.db
      .prepare("INSERT INTO owners (user_id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .run(userId, new Date().toISOString());
    return this.db.prepare("SELECT id FROM owners WHERE user_id = ?").pluck().get(userId) as number;
  }

  /** Store a fact, or confirm the live one that says the same. */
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
