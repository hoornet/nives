import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { SqliteMemoryStore, REPLACED_FACT_DAYS } from "./sqlite-store.js";

const DAY = 24 * 60 * 60 * 1000;

describe("SqliteMemoryStore", () => {
  let dir: string;
  let file: string;
  let store: SqliteMemoryStore;
  const contents = async (userId: string) => (await store.getFacts(userId)).map((f) => f.content);
  /** Every row, hidden ones included, read around the store. */
  const stored = () => {
    const db = new Database(file, { readonly: true });
    const rows = db.prepare("SELECT content FROM facts ORDER BY rowid").pluck().all();
    db.close();
    return rows;
  };
  const learn = async (userId: string, content: string, replaces?: string[]) =>
    (await store.addFacts(userId, [{ content, category: "preference", replaces }]))[0];

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "memory-store-"));
    file = path.join(dir, "sub", "memory.db");
    store = new SqliteMemoryStore(file);
  });
  afterEach(() => {
    vi.useRealTimers();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps a code saved earlier from the model, and still has it for the memory page", async () => {
    await learn("default", "The front door code is 4711");
    await learn("default", "Heating at 21 degrees");

    for (const limit of [1000, 1]) {
      const forPrompt = await store.getFactsWithinTokenLimit("default", limit, "What is the front door code?");
      expect(JSON.stringify(forPrompt)).not.toContain("4711");
    }
    expect(await store.getFactsWithinTokenLimit("default", 1000, "")).toMatchObject([{ content: "Heating at 21 degrees" }]);
    expect(await contents("default")).toEqual(["The front door code is 4711", "Heating at 21 degrees"]);
  });

  it("returns what it was given, also after a restart", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-19T10:00:00Z") });
    await store.addFacts("default", [
      { content: "Main light is light.wled_kitchen", category: "device", confidence: 0.95 },
      { content: "Uporabnik ima rad 22 °C", category: "preference" },
    ]);
    store.close();
    store = new SqliteMemoryStore(file);

    expect(await store.getFacts("default")).toEqual([
      {
        id: expect.any(String),
        userId: "default",
        content: "Main light is light.wled_kitchen",
        category: "device",
        confidence: 0.95,
        createdAt: new Date("2026-12-19T10:00:00Z"),
        confirmedAt: new Date("2026-12-19T10:00:00Z"),
      },
      expect.objectContaining({ content: "Uporabnik ima rad 22 °C", confidence: 0.8 }),
    ]);
  });

  it("keeps each user's facts apart", async () => {
    const id = await learn("ana", "Ana likes tea");
    await learn("jure", "Jure likes coffee");

    expect(await contents("ana")).toEqual(["Ana likes tea"]);
    expect(await contents("jure")).toEqual(["Jure likes coffee"]);
    expect(await contents("nobody")).toEqual([]);
    expect(await store.deleteFact("jure", id)).toBe(false);
    await learn("jure", "Jure likes cocoa", [id]);
    expect(await contents("ana")).toEqual(["Ana likes tea"]);
    expect(await store.listUsers()).toEqual(["ana", "jure"]);
  });

  it("returns every fact, not just the first hundred", async () => {
    await store.addFacts(
      "default",
      Array.from({ length: 150 }, (_, i) => ({ content: `Fact number ${i}`, category: "baseline" as const }))
    );
    expect(await store.getFacts("default")).toHaveLength(150);
  });

  describe("the same fact told again", () => {
    it("is confirmed, not stored twice, however it is written", async () => {
      vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
      const first = await learn("default", "User's name is Jure.");
      vi.setSystemTime(new Date("2026-12-19T10:00:00Z"));
      const second = await learn("default", "user's name is JURE");

      expect(second).toBe(first);
      const [fact, ...others] = await store.getFacts("default");
      expect(others).toEqual([]);
      expect(fact.createdAt).toEqual(new Date("2026-12-01T10:00:00Z"));
      expect(fact.confirmedAt).toEqual(new Date("2026-12-19T10:00:00Z"));
    });

    it("is reported by addFactIfNew", async () => {
      expect(await store.addFactIfNew("default", "Likes tea a lot", "preference")).toEqual(expect.any(String));
      expect(await store.addFactIfNew("default", "likes tea a lot!", "preference")).toBeNull();
    });

    it("keeps facts without letters or digits apart", async () => {
      await learn("default", "🐕");
      await learn("default", "🐈");
      expect(await contents("default")).toEqual(["🐕", "🐈"]);
    });
  });

  describe("replacing a fact", () => {
    it("hides the old one and keeps it out of everything that reads facts", async () => {
      const old = await learn("default", "Prefers 22 °C");
      await learn("default", "Prefers 20 °C", [old]);

      expect(await contents("default")).toEqual(["Prefers 20 °C"]);
      expect(await store.getFactsWithinTokenLimit("default", 1000, "22")).toHaveLength(1);
      expect(stored()).toEqual(["Prefers 22 °C", "Prefers 20 °C"]);
    });

    it("can go back to the earlier value", async () => {
      const a = await learn("default", "Prefers 22 °C");
      const b = await learn("default", "Prefers 20 °C", [a]);
      await learn("default", "Prefers 22 °C", [b]);
      expect(await contents("default")).toEqual(["Prefers 22 °C"]);
    });

    it("does not lose a fact that says it replaces itself", async () => {
      const id = await learn("default", "Prefers 22 °C");
      await learn("default", "prefers 22 °C", [id]);
      expect(await contents("default")).toEqual(["Prefers 22 °C"]);
    });

    it("ignores ids that do not exist", async () => {
      await learn("default", "Prefers 22 °C", ["made-up"]);
      expect(await contents("default")).toEqual(["Prefers 22 °C"]);
    });

    it("stores all of a batch or none of it", async () => {
      const old = await learn("default", "Prefers 22 °C");
      await expect(
        store.addFacts("default", [
          { content: "Prefers 20 °C", category: "preference", replaces: [old] },
          { content: null as unknown as string, category: "preference" },
        ])
      ).rejects.toThrow();
      expect(await contents("default")).toEqual(["Prefers 22 °C"]);
    });
  });

  describe("forgetting", () => {
    it("tells a fact that is not there from a failed delete", async () => {
      expect(await store.deleteFact("default", "no-such-id")).toBe(false);
      const id = await learn("default", "Prefers 22 °C");
      expect(await store.deleteFact("default", id)).toBe(true);
      expect(await store.deleteFact("default", id)).toBe(false);
      store.close();
      await expect(store.deleteFact("default", id)).rejects.toThrow();
      store = new SqliteMemoryStore(file);
    });

    it("also deletes the hidden earlier versions, and nothing else", async () => {
      const a = await learn("default", "Name is Jure");
      const b = await learn("default", "Name is HAL", [a]);
      const c = await learn("default", "Name is Dave", [b]);
      const other = await learn("default", "Prefers 22 °C");
      await learn("default", "Prefers 20 °C", [other]);

      expect(await store.deleteFact("default", c)).toBe(true);
      expect(stored()).toEqual(["Prefers 22 °C", "Prefers 20 °C"]);
    });

    it("deletes a hidden version by its content, leaving what replaced it", async () => {
      const a = await learn("default", "Name is Jure");
      await learn("default", "Name is HAL", [a]);
      await store.deleteReplaced("default", "name is jure");
      expect(stored()).toEqual(["Name is HAL"]);
    });

    it("deletes a fact that was corrected in the meantime, leaving what replaced it", async () => {
      const a = await learn("default", "Prefers 23 °C");
      const b = await learn("default", "Prefers 22 °C", [a]);
      await learn("default", "Prefers 20 °C", [b]);
      expect(await store.deleteFact("default", b)).toBe(true);
      expect(stored()).toEqual(["Prefers 20 °C"]);
    });

    it("deletes every copy of what a fact said, also one that came back since", async () => {
      const a = await learn("default", "The dog is called Rex");
      const b = await learn("default", "The dog is called Bruno", [a]);
      await learn("default", "The dog is called Rex", [b]);
      await learn("ana", "The dog is called Rex");
      expect(await store.deleteFact("default", a)).toBe(true);
      expect(await contents("default")).toEqual([]);
      expect(stored()).toEqual(["The dog is called Rex"]);
      expect(await contents("ana")).toEqual(["The dog is called Rex"]);
    });

    it("leaves nothing readable in the file", async () => {
      const id = await learn("default", "Secret word is bumblebee");
      expect(readFileSync(file).includes("bumblebee")).toBe(true);
      await store.deleteFact("default", id);
      expect(readFileSync(file).includes("bumblebee")).toBe(false);
      expect(readdirSync(path.dirname(file))).toEqual(["memory.db"]);
    });

    it("clears one user's memory completely and says how many facts it had", async () => {
      const a = await learn("default", "Prefers 22 °C");
      await learn("default", "Prefers 20 °C", [a]);
      await learn("default", "Has a dog called Rex");
      await learn("ana", "Ana likes tea");
      const cleared = vi.fn();
      store.onCleared = cleared;

      expect(await store.clearUserFacts("default")).toBe(2);
      expect(stored()).toEqual(["Ana likes tea"]);
      expect(cleared).toHaveBeenCalledOnce();
    });
  });

  describe("forgetting so that it can be put back", () => {
    it("hides the fact at once and lists it as forgotten", async () => {
      vi.useFakeTimers({ now: new Date("2026-12-22T19:40:00Z") });
      const rex = await learn("default", "The dog is called Rex");
      await learn("default", "Prefers 22 °C");
      expect(await store.hideFact("default", rex)).toBe(true);
      expect(await contents("default")).toEqual(["Prefers 22 °C"]);
      expect(await store.getReplaced("default")).toEqual([
        {
          id: rex,
          content: "The dog is called Rex",
          category: "preference",
          replacedAt: new Date("2026-12-22T19:40:00Z"),
          forgotten: true,
        },
      ]);
      // Something being learned right now must not bring it back.
      expect(store.goneSince("default", 0)).toEqual(["The dog is called Rex"]);
    });

    it("says when there is no such fact, also for someone else's", async () => {
      const id = await learn("ana", "Ana likes tea");
      expect(await store.hideFact("default", id)).toBe(false);
      expect(await store.hideFact("ana", id)).toBe(true);
      expect(await store.hideFact("ana", id)).toBe(false);
    });

    it("puts it back with what it had replaced", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a]);
      await store.hideFact("default", b);
      expect(store.goneSince("default", 0)).toEqual(["Heating at 20 degrees", "Heating at 22 degrees"]);
      expect(await store.restoreFact("default", b)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);
      expect(await store.getReplaced("default")).toEqual([
        expect.objectContaining({ id: a, forgotten: false, replacedById: b }),
      ]);
    });

    it("keeps one of the two when the earlier version is put back, and then the forgotten one", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a]);
      await store.hideFact("default", b);
      expect(await store.restoreFact("default", a)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);
      expect(await store.getReplaced("default")).toEqual([
        expect.objectContaining({ id: b, forgotten: false, replacedById: a }),
      ]);
      expect(await store.restoreFact("default", b)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);
      expect(await store.restoreFact("default", a)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);
      // Once put back it is a fact like any other, also when it is replaced again.
      await store.hideFact("default", a);
      await store.restoreFact("default", a);
      await store.correctFact("default", a, "Heating at 19 degrees");
      expect((await store.getReplaced("default")).some((r) => r.forgotten)).toBe(false);
    });

    it("comes back when it is told again, with what it had replaced", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a]);
      await store.hideFact("default", b);
      expect(await learn("default", "heating at 20 degrees.")).toBe(b);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);
      expect(await store.getReplaced("default")).toEqual([
        expect.objectContaining({ id: a, forgotten: false, replacedById: b }),
      ]);
      expect(await store.restoreFact("default", a)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);

      await store.hideFact("default", a);
      expect(await store.addFactIfNew("default", "Heating at 22 degrees", "preference")).toBe(a);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);
    });

    it("keeps one of the two when the earlier version is told again", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a]);
      await store.hideFact("default", b);
      expect(await learn("default", "Heating at 22 degrees")).toBe(a);
      expect(await store.getReplaced("default")).toEqual([
        expect.objectContaining({ id: b, forgotten: false, replacedById: a }),
      ]);
      expect(await store.restoreFact("default", b)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);
    });

    it("leaves nothing behind when it was told again, corrected and then deleted", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a]);
      await store.hideFact("default", b);
      const again = await learn("default", "Heating at 20 degrees");
      const c = await learn("default", "Heating at 21 degrees", [again]);
      expect(await store.deleteFact("default", c)).toBe(true);
      expect(stored()).toEqual([]);
    });

    it("comes back when another memory is corrected to say the same", async () => {
      const a = await learn("default", "Heating at 20 degrees");
      await store.hideFact("default", a);
      const b = await learn("default", "Heating at 21 degrees");
      expect(await store.correctFact("default", b, "Heating at 20 degrees")).toBe(a);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);
      expect(await store.getReplaced("default")).toEqual([
        expect.objectContaining({ id: b, forgotten: false, replacedById: a }),
      ]);
    });

    it("is stored anew when it is told again after its time", async () => {
      vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
      const id = await learn("default", "The dog is called Rex");
      await store.hideFact("default", id);
      vi.setSystemTime(Date.now() + (REPLACED_FACT_DAYS + 1) * DAY);
      expect(await learn("default", "The dog is called Rex")).not.toBe(id);
      expect(await store.removeExpired()).toBe(1);
      expect(await contents("default")).toEqual(["The dog is called Rex"]);
    });

    it("can be deleted for good like one in use, with its earlier versions", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a]);
      await learn("default", "The dog is called Rex");
      await store.hideFact("default", b);
      expect(await store.deleteFact("default", b)).toBe(true);
      expect(stored()).toEqual(["The dog is called Rex"]);
      expect(await store.deleteFact("default", b)).toBe(false);
    });

    it("can be deleted at once, and is deleted after its time", async () => {
      vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
      const rex = await learn("default", "The dog is called Rex");
      const max = await learn("default", "The cat is called Max");
      await store.hideFact("default", rex);
      await store.hideFact("default", max);
      expect(await store.deleteReplacedFact("default", rex)).toBe(true);
      expect(stored()).toEqual(["The cat is called Max"]);
      vi.setSystemTime(Date.now() + (REPLACED_FACT_DAYS + 1) * DAY);
      expect(await store.getReplaced("default")).toEqual([]);
      expect(await store.restoreFact("default", max)).toBe(false);
      expect(await store.removeExpired()).toBe(1);
      expect(stored()).toEqual([]);
    });

    it("goes with its earlier versions when it is deleted at once on the page", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 21 degrees", [a]);
      const c = await learn("default", "Heating at 20 degrees", [b]);
      await store.hideFact("default", c);
      const mark = store.mark();
      expect(await store.deleteReplacedFact("default", c)).toBe(true);
      expect(stored()).toEqual([]);
      expect(store.goneSince("default", mark)).toHaveLength(3);
    });

    it("keeps no code an earlier version gave, and the other versions stay in line", async () => {
      const a = await learn("default", "The front door has a lock");
      const b = await learn("default", "The front door code is 4711", [a]);
      const c = await learn("default", "The front door has a new keypad", [b]);
      const mark = store.mark();
      await store.hideFact("default", c);
      expect(stored()).toEqual(["The front door has a lock", "The front door has a new keypad"]);
      expect(readFileSync(file).includes("4711")).toBe(false);
      expect(store.goneSince("default", mark)).toContain("The front door code is 4711");
      expect(await store.restoreFact("default", c)).toBe(true);
      expect(await store.getReplaced("default")).toEqual([expect.objectContaining({ id: a, replacedById: c })]);
    });

    it("is not called forgotten when it is replaced after an older version put it back", async () => {
      const ids = [await learn("default", "Heating at 22 degrees"), await learn("default", "Ana likes tea")];
      const db = new Database(file); // 2.14 doesn't know the column, so it leaves it as it was
      db.exec("UPDATE facts SET forgotten = 1");
      db.close();
      await learn("default", "Heating at 20 degrees", [ids[0]!]);
      await store.correctFact("default", ids[1]!, "Ana likes coffee");
      expect((await store.getReplaced("default")).map((r) => r.forgotten)).toEqual([false, false]);
    });

    it("works in a file from before it could, which an older version can still open", async () => {
      store.close();
      const db = new Database(file);
      db.exec("ALTER TABLE facts DROP COLUMN forgotten");
      db.close();
      store = new SqliteMemoryStore(file);
      const id = await learn("default", "The dog is called Rex");
      expect(await store.hideFact("default", id)).toBe(true);
      expect(await store.getReplaced("default")).toEqual([expect.objectContaining({ id, forgotten: true })]);
      const raw = new Database(file, { readonly: true });
      // 2.14 refuses any other number, and skips columns it doesn't know.
      expect(raw.pragma("user_version", { simple: true })).toBe(1);
      raw.close();
    });
  });

  it("never stores the message it is asked to match", async () => {
    await learn("default", "Prefers 22 °C");
    await store.getFactsWithinTokenLimit("default", 1, "my secret is bumblebee");
    store.close();
    expect(readFileSync(file).includes("bumblebee")).toBe(false);
    store = new SqliteMemoryStore(file);
  });

  it("removes replaced facts after their time, and only those", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
    const a = await learn("default", "Prefers 22 °C");
    await learn("default", "Prefers 20 °C", [a]);
    vi.setSystemTime(Date.now() + (REPLACED_FACT_DAYS - 1) * DAY);
    expect(await store.removeExpired()).toBe(0);
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await store.removeExpired()).toBe(1);
    expect(stored()).toEqual(["Prefers 20 °C"]);
  });

  describe("while older memories are still to be imported", () => {
    beforeEach(() => {
      store.importPending = true;
    });

    it("answers without memories and refuses to read, learn, delete or clear", async () => {
      expect(await store.getFactsWithinTokenLimit("default", 1000, "hi")).toEqual([]);
      for (const action of [
        () => store.getFacts("default"),
        () => store.addFacts("default", [{ content: "New fact", category: "preference" }]),
        () => store.addFactIfNew("default", "New fact", "preference"),
        () => store.deleteFact("default", "x"),
        () => store.deleteReplaced("default", "x"),
        () => store.clearUserFacts("default"),
        () => store.listUsers(),
      ]) {
        await expect(action()).rejects.toThrow(/not been moved/);
      }
      expect(stored()).toEqual([]);
    });
  });

  describe("import", () => {
    const at = (day: number) => new Date(Date.UTC(2026, 10, day));

    it("keeps text, category, confidence and dates, and folds duplicates", async () => {
      store.importPending = true;
      const record = store.importFacts([
        { userId: "default", content: "Name is Jure.", category: "identity", confidence: 0.9, createdAt: at(5) },
        { userId: "default", content: "name is jure", category: "identity", confidence: 0.8, createdAt: at(9) },
        { userId: "ana", content: "Name is Jure.", category: "identity", confidence: 0.7, createdAt: at(1) },
      ]);

      expect(record).toMatchObject({ users: 2, facts: 2, duplicates: 1 });
      expect(store.importPending).toBe(false);
      expect(await store.getFacts("default")).toEqual([
        expect.objectContaining({
          content: "Name is Jure.",
          category: "identity",
          confidence: 0.9,
          createdAt: at(5),
          confirmedAt: at(9),
        }),
      ]);
      expect(await contents("ana")).toEqual(["Name is Jure."]);
    });

    it("keeps facts that differ only in a sign or a vowel mark", async () => {
      const texts = ["Alarm below -5°C", "Alarm below 5°C", "नाम काला है", "नाम किला है"];
      store.importFacts(
        texts.map((content, i) => ({ userId: "u", content, category: "baseline", confidence: 1, createdAt: at(i + 1) }))
      );
      expect(await contents("u")).toEqual(texts);
    });

    it("tells those who wait for it", async () => {
      await store.whenImported();
      store.importPending = true;
      const told = vi.fn();
      const waiting = store.whenImported().then(told);
      await Promise.resolve();
      expect(told).not.toHaveBeenCalled();
      store.importFacts([]);
      await waiting;
    });

    it("is recorded together with the facts, and only once", async () => {
      expect(store.importRecord()).toBeNull();
      expect(() =>
        store.importFacts([
          { userId: "default", content: "Fine", category: "identity", confidence: 1, createdAt: at(1) },
          { userId: "default", content: null as unknown as string, category: "identity", confidence: 1, createdAt: at(1) },
        ])
      ).toThrow();
      expect(store.importRecord()).toBeNull();
      expect(stored()).toEqual([]);

      store.importFacts([]);
      expect(store.importRecord()).toMatchObject({ facts: 0, at: expect.any(String) });
      expect(() => store.importFacts([])).toThrow(/already/);
    });
  });

  describe("for the memory page", () => {
    it("corrects a fact and keeps the old wording hidden", async () => {
      const id = await learn("default", "The dog is called Rex");
      const newId = await store.correctFact("default", id!, "The dog is called Max");
      expect(newId).not.toBe(id);
      expect(await contents("default")).toEqual(["The dog is called Max"]);
      expect(await store.getReplaced("default")).toEqual([
        {
          id,
          content: "The dog is called Rex",
          category: "preference",
          replacedAt: expect.any(Date),
          forgotten: false,
          replacedBy: "The dog is called Max",
          replacedById: newId,
        },
      ]);
      expect(store.goneSince("default", 0)).toEqual(["The dog is called Rex"]);
    });

    it("changes the text in place when only case or spacing changed", async () => {
      const id = await learn("default", "the dog is called rex");
      expect(await store.correctFact("default", id!, "The dog is called Rex.")).toBe(id);
      expect(await contents("default")).toEqual(["The dog is called Rex."]);
      expect(await store.getReplaced("default")).toEqual([]);
    });

    it("folds a correction into a fact that already says it", async () => {
      const rex = await learn("default", "The dog is called Rex");
      const max = await learn("default", "The dog is called Max");
      expect(await store.correctFact("default", rex!, "the dog is called max")).toBe(max);
      expect(await contents("default")).toEqual(["The dog is called Max"]);
      expect(await store.getReplaced("default")).toEqual([
        expect.not.objectContaining({ replacedBy: expect.anything() }),
      ]);

      // Undoing it brings Rex back and leaves Max alone: Max was there on its own.
      expect(await store.restoreFact("default", rex!)).toBe(true);
      expect(await contents("default")).toEqual(["The dog is called Rex", "The dog is called Max"]);
      expect(await store.getReplaced("default")).toEqual([]);

      // Forgetting Rex now takes nothing else with it.
      expect(await store.deleteFact("default", rex!)).toBe(true);
      expect(await contents("default")).toEqual(["The dog is called Max"]);
      expect(stored()).toEqual(["The dog is called Max"]);
    });

    it("puts one of two back at a time, also after a correction that landed on another fact", async () => {
      const a = await learn("default", "The dog is called Rex");
      const b = await store.correctFact("default", a, "The dog is called Max");
      await learn("default", "The cat is called Max");
      expect(await store.correctFact("default", b!, "The cat is called Max")).not.toBe(b);
      expect(await store.restoreFact("default", a)).toBe(true);
      expect(await contents("default")).toEqual(["The dog is called Rex", "The cat is called Max"]);
      expect(await store.restoreFact("default", b!)).toBe(true);
      expect(await contents("default")).toEqual(["The dog is called Max", "The cat is called Max"]);
    });

    it("leaves a fact alone that a learned correction landed on", async () => {
      const twenty = await learn("default", "Heating at 20 degrees");
      const a = await learn("default", "Heating at 22 degrees");
      expect(await learn("default", "Heating at 20 degrees", [a!])).toBe(twenty);
      expect(await store.restoreFact("default", a!)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 20 degrees", "Heating at 22 degrees"]);
      expect(store.goneSince("default", 0)).toEqual([]);
    });

    it("only touches the facts of the user it is asked for", async () => {
      const id = await learn("ana", "Ana likes tea");
      expect(await store.correctFact("default", id!, "Ana likes coffee")).toBeNull();
      await store.correctFact("ana", id!, "Ana likes coffee");
      const [old] = await store.getReplaced("ana");
      expect(await store.restoreFact("default", old.id)).toBe(false);
      expect(await store.deleteReplacedFact("default", old.id)).toBe(false);
      expect(await store.getReplaced("default")).toEqual([]);
      expect(await contents("ana")).toEqual(["Ana likes coffee"]);
      expect(await store.getReplaced("ana")).toHaveLength(1);
    });

    it("puts a replaced fact back in place of the last correction", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a!]);
      await learn("default", "Heating at 21 degrees", [b!]);
      expect(await store.restoreFact("default", a!)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);
      expect(await store.getReplaced("default")).toEqual([
        expect.objectContaining({ content: "Heating at 21 degrees", replacedBy: "Heating at 22 degrees" }),
        expect.objectContaining({ content: "Heating at 20 degrees", replacedBy: "Heating at 22 degrees" }),
      ]);

      // Forgetting it takes the whole history along.
      expect(await store.deleteFact("default", a!)).toBe(true);
      expect(await store.getReplaced("default")).toEqual([]);
      expect(stored()).toEqual([]);
    });

    it("goes back and forth between a correction and what it replaced", async () => {
      const id = await learn("default", "Heating at 22 degrees");
      const twenty = await store.correctFact("default", id!, "Heating at 20 degrees");
      expect(await store.restoreFact("default", id!)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);
      expect(await store.restoreFact("default", twenty!)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);

      const a = await learn("default", "Lights at 30 percent");
      const b = await learn("default", "Lights at 40 percent", [a!]);
      const c = await learn("default", "Lights at 50 percent", [b!]);
      expect(await store.restoreFact("default", a!)).toBe(true);
      expect(await store.restoreFact("default", c!)).toBe(true);
      expect((await contents("default")).filter((f) => f.startsWith("Lights"))).toEqual(["Lights at 50 percent"]);
    });

    it("does not put a fact back twice", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a!]);
      await learn("default", "Heating at 22 degrees", [b!]);
      expect(await store.restoreFact("default", a!)).toBe(false);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);
    });

    it("can't put back a wording that was forgotten by name", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a!]);
      await store.deleteReplaced("default", "Heating at 22 degrees");
      expect(await store.restoreFact("default", a!)).toBe(false);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);
      expect(b).toBeDefined();
    });

    it("deletes only the replaced fact it is asked to", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      const b = await learn("default", "Heating at 20 degrees", [a!]);
      await learn("default", "Heating at 21 degrees", [b!]);
      expect(await store.deleteReplacedFact("default", b!)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 21 degrees"]);
      expect(await store.getReplaced("default")).toEqual([
        expect.objectContaining({ id: a, content: "Heating at 22 degrees", replacedBy: "Heating at 21 degrees" }),
      ]);
      expect(store.goneSince("default", 0)).toEqual(["Heating at 20 degrees"]);
      expect(await store.deleteReplacedFact("default", b!)).toBe(false);

      // The older one can still be put back, and forgetting the current one still takes it along.
      expect(await store.restoreFact("default", a!)).toBe(true);
      expect(await contents("default")).toEqual(["Heating at 22 degrees"]);
      expect(await store.deleteFact("default", a!)).toBe(true);
      expect(stored()).toEqual([]);
    });

    it("neither lists nor puts back a replaced fact past its time", async () => {
      const a = await learn("default", "Heating at 22 degrees");
      await learn("default", "Heating at 20 degrees", [a!]);
      vi.useFakeTimers({ now: Date.now() + (REPLACED_FACT_DAYS + 1) * DAY });
      expect(await store.getReplaced("default")).toEqual([]);
      expect(await store.restoreFact("default", a!)).toBe(false);
      expect(await store.deleteReplacedFact("default", a!)).toBe(false);
      expect(await contents("default")).toEqual(["Heating at 20 degrees"]);
    });

    it("does not delete a live fact as if it were replaced", async () => {
      const id = await learn("default", "Ana likes tea");
      expect(await store.deleteReplacedFact("default", id!)).toBe(false);
      expect(await contents("default")).toEqual(["Ana likes tea"]);
    });

    it("remembers which memory is the household's", () => {
      expect(store.household()).toBeNull();
      store.setHousehold({ userId: "default", sharedMemory: true });
      store.setHousehold({ userId: "home", sharedMemory: false });
      store.close();
      store = new SqliteMemoryStore(file);
      expect(store.household()).toEqual({ userId: "home", sharedMemory: false });
    });
  });

  it("refuses a file written by a newer version instead of guessing", () => {
    store.close();
    const db = new Database(file);
    db.pragma("user_version = 99");
    db.close();
    expect(() => new SqliteMemoryStore(file)).toThrow(/newer version/);
    const back = new Database(file);
    back.pragma("user_version = 1");
    back.close();
    store = new SqliteMemoryStore(file);
  });
});
