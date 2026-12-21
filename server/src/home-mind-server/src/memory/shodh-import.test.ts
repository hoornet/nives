import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { SqliteMemoryStore } from "./sqlite-store.js";
import {
  IMPORT_FAILED_NOTIFICATION_ID,
  OLD_DATA_DAYS,
  moveShodhMemories,
  readShodh,
  removeOldShodhData,
} from "./shodh-import.js";

const DAY = 24 * 60 * 60 * 1000;

interface Entry {
  id: string;
  content: string;
  tags: string[];
  importance?: number;
  original?: number;
  created?: string;
}

const fact = (id: string, content: string, category = "preference", more: Partial<Entry> = {}): Entry => ({
  id,
  content,
  tags: [category, "home-mind"],
  ...more,
});

/** Answers the four calls the import makes, the way Shodh 0.2.0 does. */
function fakeShodh(users: Record<string, Entry[]>) {
  const state = { users, hideFromRecall: new Set<string>(), fail: false, requests: 0 };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      state.requests++;
      const url = new URL(req.url!, "http://x");
      const send = (data: unknown, status = 200) => res.writeHead(status).end(JSON.stringify(data));
      if (url.pathname === "/health") return send({});
      if (req.headers["x-api-key"] !== "key") return send({ code: "UNAUTHORIZED" }, 401);
      if (state.fail) return send({ code: "BOOM", message: "private memory text" }, 500);
      if (url.pathname === "/api/users") return send(Object.keys(state.users));
      if (url.pathname.startsWith("/api/list/")) {
        const all = state.users[decodeURIComponent(url.pathname.slice(10))];
        const memories = all.slice(0, Number(url.searchParams.get("limit")));
        return send({ memories: memories.map(({ id, tags }) => ({ id, tags })), total: all.length });
      }
      const { user_id, tags, limit } = JSON.parse(body);
      const found = state.users[user_id].filter(
        (e) => e.tags.includes(tags[0]) && !state.hideFromRecall.has(e.id)
      );
      send({
        memories: found.slice(0, limit).map((e) => ({
          id: e.id,
          importance: e.importance ?? 0.8,
          created_at: e.created ?? "2026-11-05T10:00:00.123456789Z",
          experience: {
            content: e.content,
            tags: e.tags,
            experience_type: "Context",
            importance_override: e.original,
          },
        })),
      });
    });
  });
  return { state, server };
}

const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

describe("importing memories from Shodh", () => {
  let dir: string;
  let store: SqliteMemoryStore;
  let shodh: ReturnType<typeof fakeShodh>;
  let shodhUrl: string;
  const ha = { callService: vi.fn() };

  beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    ha.callService.mockReset().mockResolvedValue(undefined);
    dir = mkdtempSync(path.join(tmpdir(), "shodh-import-"));
    store = new SqliteMemoryStore(path.join(dir, "memory.db"));
    shodh = fakeShodh({
      default: [
        fact("1", "User's name is Jure", "identity", { original: 0.95, importance: 0.05 }),
        fact("2", "Main light is light.wled_kitchen", "device"),
        fact("3", "user's name is jure.", "identity", { created: "2026-11-09T10:00:00Z" }),
        { id: "4", content: "User: an old chat message", tags: ["chat", "user"] },
      ],
      "0123456789abcdef": [fact("5", "Ana likes tea")],
    });
    shodhUrl = await listen(shodh.server);
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    store.close();
    await new Promise((resolve) => shodh.server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  const source = () => ({ baseUrl: shodhUrl, apiKey: "key" });

  describe("readShodh", () => {
    it("reads our facts of every user, with the category we gave them and the confidence they were stored with", async () => {
      const facts = await readShodh(source());
      expect(facts).toHaveLength(4);
      expect(facts).toContainEqual({
        userId: "default",
        content: "User's name is Jure",
        category: "identity",
        confidence: 0.95,
        createdAt: new Date("2026-11-05T10:00:00.123Z"),
      });
      expect(facts).toContainEqual(expect.objectContaining({ content: "Ana likes tea", userId: "0123456789abcdef" }));
      expect(facts.find((f) => f.content.startsWith("Main light"))?.category).toBe("device");
      expect(facts.some((f) => f.content.includes("chat message"))).toBe(false);
    });

    it("fails when a listed fact is missing from what it read", async () => {
      shodh.state.hideFromRecall.add("2");
      await expect(readShodh(source())).rejects.toThrow(/incomplete/);
    });

    it("fails rather than leave facts behind when there are more than one answer holds", async () => {
      shodh.state.users.big = Array.from({ length: 10_000 }, (_, i) => fact(`b${i}`, `Fact ${i}`));
      await expect(readShodh(source())).rejects.toThrow(/more/);
    });

    it("reads more facts than one answer holds", async () => {
      shodh.state.users.big = ["device", "preference"].flatMap((category) =>
        Array.from({ length: 6000 }, (_, i) => fact(`${category}${i}`, `${category} ${i}`, category))
      );
      expect((await readShodh(source())).filter((f) => f.userId === "big")).toHaveLength(12_000);
    });

    it("keeps a fact of ours whose category it doesn't know", async () => {
      shodh.state.users.default.push(fact("6", "Odd one", "unheard-of"));
      expect(await readShodh(source())).toContainEqual(
        expect.objectContaining({ content: "Odd one", category: "preference" })
      );
    });

    it("never repeats what Shodh answered in an error", async () => {
      shodh.state.fail = true;
      const error = await readShodh(source()).catch((err) => String(err));
      expect(error).toContain("500");
      expect(error).not.toContain("private memory text");
    });
  });

  describe("moveShodhMemories", () => {
    const move = (more = {}) => moveShodhMemories(store, ha, { shodhUrl, shodhApiKey: "key", ...more });

    it("moves them once", async () => {
      await move();
      expect((await store.getFacts("default")).map((f) => f.content)).toEqual([
        "User's name is Jure",
        "Main light is light.wled_kitchen",
      ]);
      expect((await store.getFacts("0123456789abcdef")).map((f) => f.content)).toEqual(["Ana likes tea"]);

      await store.clearUserFacts("default");
      const requests = shodh.state.requests;
      await move();
      expect(await store.getFacts("default")).toEqual([]);
      expect(shodh.state.requests).toBe(requests);
    });

    it("does nothing on a fresh install", async () => {
      await move({ shodhUrl: undefined, shodhStorage: path.join(dir, "none") });
      expect(store.importPending).toBe(false);
      expect(store.importRecord()).toBeNull();
      expect(ha.callService).not.toHaveBeenCalled();
    });

    it("tells the user when it fails, keeps trying, and takes the notice away once it works", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      shodh.state.fail = true;
      await move({ retryMs: 1000 });
      expect(store.importPending).toBe(true);
      expect(store.importRecord()).toBeNull();
      expect(ha.callService).toHaveBeenLastCalledWith(
        "persistent_notification",
        "create",
        undefined,
        expect.objectContaining({ notification_id: IMPORT_FAILED_NOTIFICATION_ID })
      );

      shodh.state.fail = false;
      vi.advanceTimersByTime(1000);
      vi.useRealTimers();
      await vi.waitFor(() =>
        expect(ha.callService).toHaveBeenLastCalledWith("persistent_notification", "dismiss", undefined, {
          notification_id: IMPORT_FAILED_NOTIFICATION_ID,
        })
      );
      expect(store.importPending).toBe(false);
      expect(await store.getFacts("default")).toHaveLength(2);
    });

    it("goes on trying to take the notice away when Home Assistant is down", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      shodh.state.fail = true;
      await move({ retryMs: 1000 });
      shodh.state.fail = false;
      ha.callService.mockRejectedValueOnce(new Error("down"));
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(store.importPending).toBe(false), { interval: 5 });
      await vi.waitFor(() => expect(ha.callService).toHaveBeenCalledTimes(2), { interval: 5 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(ha.callService).toHaveBeenCalledTimes(3);
      expect(ha.callService.mock.calls.slice(1).every(([, service]) => service === "dismiss")).toBe(true);
    });

    it("keeps going when Home Assistant can't show the notice", async () => {
      ha.callService.mockRejectedValue(new Error("not up yet"));
      shodh.state.fail = true;
      const { stop: cancel } = await move();
      expect(store.importPending).toBe(true);
      cancel();
    });

    it("starts Shodh itself for the copy, and stops it afterwards", async () => {
      const storage = path.join(dir, "shodh");
      mkdirSync(storage);
      writeFileSync(path.join(storage, "data"), "x");
      const stop = vi.fn();
      const start = vi.fn().mockResolvedValue({ ...source(), stop });
      await move({ shodhUrl: undefined, shodhStorage: storage, start });
      expect(start).toHaveBeenCalledWith(storage);
      expect(stop).toHaveBeenCalledOnce();
      expect(await store.getFacts("default")).toHaveLength(2);
      expect(existsSync(storage)).toBe(true);
    });

    it("can start fresh when the earlier memories can't be read", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      shodh.state.fail = true;
      const { startFresh } = await move({ retryMs: 1000 });
      const waiting = store.whenImported();
      const requests = shodh.state.requests;

      expect(await startFresh()).toBe(true);
      await waiting;
      expect(store.importPending).toBe(false);
      expect(store.importRecord()).toMatchObject({ facts: 0, startedFresh: true });
      expect(ha.callService).toHaveBeenLastCalledWith("persistent_notification", "dismiss", undefined, {
        notification_id: IMPORT_FAILED_NOTIFICATION_ID,
      });
      await store.addFacts("default", [{ content: "User's name is Jure", category: "identity" }]);

      // No more tries, and a second press changes nothing.
      shodh.state.fail = false;
      await vi.advanceTimersByTimeAsync(5000);
      expect(shodh.state.requests).toBe(requests);
      expect(await startFresh()).toBe(false);
      expect(await store.getFacts("default")).toHaveLength(1);
    });

    it("takes the notice away after a try that was still reporting its failure", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      shodh.state.fail = true;
      const { startFresh } = await move({ retryMs: 1000 });
      let shown!: () => void;
      ha.callService.mockImplementationOnce(() => new Promise<void>((resolve) => (shown = () => resolve())));
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(ha.callService).toHaveBeenCalledTimes(2), { interval: 5 });

      const fresh = startFresh();
      await vi.advanceTimersByTimeAsync(0);
      expect(ha.callService).toHaveBeenCalledTimes(2);
      shown();
      expect(await fresh).toBe(true);
      expect(ha.callService.mock.calls.map(([, service]) => service)).toEqual(["create", "create", "dismiss"]);
    });

    it("keeps trying when starting fresh can't be written", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      shodh.state.fail = true;
      const { startFresh, stop: cancel } = await move({ retryMs: 1000 });
      vi.spyOn(store, "importFacts").mockImplementationOnce(() => {
        throw new Error("disk full");
      });
      await expect(startFresh()).rejects.toThrow("disk full");
      expect(store.importPending).toBe(true);

      shodh.state.fail = false;
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(store.importPending).toBe(false), { interval: 5 });
      expect(await store.getFacts("default")).toHaveLength(2);
      cancel();
    });

    it("goes on trying to take the notice away after starting fresh", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      shodh.state.fail = true;
      const { startFresh, stop: cancel } = await move({ retryMs: 1000 });
      ha.callService.mockRejectedValueOnce(new Error("down"));
      expect(await startFresh()).toBe(true);
      expect(ha.callService).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(ha.callService).toHaveBeenCalledTimes(3);
      expect(ha.callService).toHaveBeenLastCalledWith("persistent_notification", "dismiss", undefined, {
        notification_id: IMPORT_FAILED_NOTIFICATION_ID,
      });
      cancel();
      await vi.advanceTimersByTimeAsync(5000);
      expect(ha.callService).toHaveBeenCalledTimes(3);
    });

    it("has nothing to start fresh from once the memories are moved", async () => {
      const { startFresh } = await move();
      expect(await startFresh()).toBe(false);
      expect(await store.getFacts("default")).toHaveLength(2);
    });

    it("stops Shodh when the copy fails too", async () => {
      const storage = path.join(dir, "shodh");
      mkdirSync(storage);
      writeFileSync(path.join(storage, "data"), "x");
      shodh.state.fail = true;
      const stop = vi.fn();
      const { stop: cancel } = await move({
        shodhUrl: undefined,
        shodhStorage: storage,
        start: async () => ({ ...source(), stop }),
      });
      expect(stop).toHaveBeenCalledOnce();
      cancel();
    });
  });

  describe("the old data", () => {
    let storage: string;
    beforeEach(() => {
      storage = path.join(dir, "shodh");
      mkdirSync(storage);
      writeFileSync(path.join(storage, "data"), "x");
    });

    it("stays until it has been moved, then for a while longer", async () => {
      await removeOldShodhData(store, storage);
      expect(existsSync(storage)).toBe(true);

      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T10:00:00Z") });
      store.importFacts([]);
      vi.setSystemTime(Date.now() + (OLD_DATA_DAYS - 1) * DAY);
      await removeOldShodhData(store, storage);
      expect(existsSync(storage)).toBe(true);
      vi.setSystemTime(Date.now() + 2 * DAY);
      await removeOldShodhData(store, storage);
      expect(existsSync(storage)).toBe(false);
    });

    it("goes at once when the user clears a memory", async () => {
      await moveShodhMemories(store, ha, {
        shodhStorage: storage,
        start: async () => ({ ...source(), stop: async () => {} }),
      });
      expect(existsSync(storage)).toBe(true);
      await store.clearUserFacts("default");
      expect(existsSync(storage)).toBe(false);
    });
  });
});
