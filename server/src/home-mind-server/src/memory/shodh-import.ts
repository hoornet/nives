/**
 * One-time move from Shodh Memory, the store used up to 2.12.
 *
 * Shodh is started for the copy alone and never again. Its data stays for a
 * while as the way back, then goes. Nothing it answers may reach the log: error
 * texts can hold stored memories.
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import type { HomeAssistantClient } from "../ha/client.js";
import type { ImportedFact, SqliteMemoryStore } from "./sqlite-store.js";
import type { FactCategory } from "./types.js";

/** How long Shodh's own data is kept after the move. */
export const OLD_DATA_DAYS = 30;

/** Written on every fact this server has ever stored, next to its category. */
const OWN_TAG = "home-mind";
const CATEGORIES: readonly string[] = ["baseline", "preference", "identity", "device", "pattern", "correction"];
/** The most one answer of /api/recall/tags holds. */
const MAX_RECALLED = 10_000;
/** The most one answer of /api/list holds. */
const MAX_LISTED = 1000;
const SHODH_BINARY = "/usr/local/bin/shodh";
const START_TIMEOUT_MS = 120_000;

export const IMPORT_FAILED_NOTIFICATION_ID = "nives_memory_move";
export const IMPORT_FAILED_MESSAGE = {
  title: "Nives hasn't moved its memories yet",
  message:
    "This version of Nives keeps its memories in a new place, and moving them there hasn't worked yet. " +
    "Nothing is lost. Until the move is done, Nives controls your home as usual but answers without its " +
    "memories and doesn't learn new ones.\n\n" +
    "It tries again every 10 minutes. If this notice doesn't clear, restart the Nives add-on. If that " +
    "doesn't help either, [tell us](https://github.com/hoornet/nives/issues) and we'll be happy to help.",
};

export interface ShodhSource {
  baseUrl: string;
  apiKey: string;
}

export interface RunningShodh extends ShodhSource {
  stop: () => void | Promise<void>;
}

export interface MoveOptions {
  /** A Shodh that is already running, as with Docker Compose. */
  shodhUrl?: string;
  shodhApiKey?: string;
  /** Shodh's data folder; the server starts Shodh on it by itself. */
  shodhStorage?: string;
  retryMs?: number;
  start?: (storage: string) => Promise<RunningShodh>;
}

interface RecalledMemory {
  id: string;
  importance: number;
  created_at: string;
  experience: { content: string; tags: string[]; importance_override?: number | null };
}

/** Every fact of ours that this Shodh holds, for all users. */
export async function readShodh({ baseUrl, apiKey }: ShodhSource): Promise<ImportedFact[]> {
  const request = async <T>(endpoint: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}${endpoint}`, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Shodh answered ${endpoint.split("/")[2]} with HTTP ${response.status}`);
    // Parse here: the error of response.json() quotes the answer.
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error("Shodh's answer is not valid JSON");
    }
  };

  const facts: ImportedFact[] = [];
  for (const userId of await request<string[]>("/api/users")) {
    // Category by category, because one answer holds a limited number of facts,
    // and then all at once, for one that has no category we know.
    const memories = new Map<string, RecalledMemory>();
    for (const tag of [...CATEGORIES, OWN_TAG]) {
      const answer = await request<{ memories: RecalledMemory[] }>("/api/recall/tags", {
        user_id: userId,
        tags: [tag],
        limit: MAX_RECALLED,
      });
      if (tag !== OWN_TAG && answer.memories.length >= MAX_RECALLED) {
        throw new Error("Shodh holds more facts than it can hand over at once");
      }
      for (const memory of answer.memories) memories.set(memory.id, memory);
    }

    // Another reading, by another route, to notice facts missing from those.
    const listed = await request<{ memories: { id: string; tags: string[] }[] }>(
      `/api/list/${encodeURIComponent(userId)}?limit=${MAX_LISTED}`
    );
    const missed = listed.memories.filter(({ id, tags }) => tags.includes(OWN_TAG) && !memories.has(id)).length;
    if (missed > 0) throw new Error(`Shodh's answer is incomplete: ${missed} facts are missing`);

    for (const { experience, importance, created_at } of memories.values()) {
      if (!experience.tags.includes(OWN_TAG) || !experience.content.trim()) continue;
      // The tag, not Shodh's own type, which has no match for some categories.
      const category = experience.tags.find((tag) => CATEGORIES.includes(tag)) ?? "preference";
      facts.push({
        userId,
        content: experience.content,
        category: category as FactCategory,
        // Shodh lowers `importance` by itself when facts resemble each other.
        confidence: experience.importance_override ?? importance,
        createdAt: new Date(created_at),
      });
    }
  }
  return facts;
}

/** Start Shodh on its data folder, reachable only from here and only with a key made up for this run. */
export async function startShodh(storage: string, binary = SHODH_BINARY): Promise<RunningShodh> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));

  const apiKey = randomBytes(32).toString("hex");
  const child = spawn(
    binary,
    ["server", "--host", "127.0.0.1", "--port", String(port), "--storage", storage, "--production"],
    {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, SHODH_API_KEYS: apiKey, SHODH_OFFLINE: "true" },
      stdio: "ignore",
    }
  );
  let ended: string | undefined;
  const exited = new Promise<void>((resolve) => {
    child.once("error", (err) => {
      ended = err.message;
      resolve();
    });
    child.once("exit", (code, signal) => {
      ended = `it ended with ${signal ?? `code ${code}`}`;
      resolve();
    });
  });
  const stop = async () => {
    if (ended) return;
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(force);
  };

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!ended && Date.now() < deadline) {
    try {
      if ((await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5000) })).ok) {
        return { baseUrl, apiKey, stop };
      }
    } catch {
      // Not listening yet.
    }
    await sleep(200);
  }
  await stop();
  throw new Error(`Shodh did not start: ${ended ?? "no answer in time"}`);
}

export interface MemoryMove {
  /** Stop trying. */
  stop(): void;
  /**
   * Give up on the earlier memories and use the new memory empty. Their data
   * stays on disk as long as after a move. False if there was nothing waiting.
   */
  startFresh(): Promise<boolean>;
}

/**
 * Move the memories if that has not happened yet. Returns once they are there
 * or the first try failed; then it goes on trying in the background, with the
 * store closed for changes.
 */
export async function moveShodhMemories(
  store: SqliteMemoryStore,
  ha: Pick<HomeAssistantClient, "callService">,
  { shodhUrl, shodhApiKey = "", shodhStorage, retryMs = 600_000, start = startShodh }: MoveOptions
): Promise<MemoryMove> {
  if (shodhStorage) store.onCleared = () => fs.rm(shodhStorage, { recursive: true, force: true });
  const hasOldData = Boolean(shodhUrl) || (shodhStorage !== undefined && existsSync(shodhStorage));
  if (store.importRecord() || !hasOldData) return { stop: () => {}, startFresh: async () => false };

  store.importPending = true;
  let timer: NodeJS.Timeout | undefined;
  let noticeTimer: NodeJS.Timeout | undefined;
  /** No more tries to move the memories. */
  let stopped = false;
  /** Shutting down: nothing more at all. */
  let closed = false;
  // One notice call at a time, in order, so a slow "create" can't land after the "dismiss" that follows it.
  let notices: Promise<unknown> = Promise.resolve();
  const notice = (service: "create" | "dismiss", text = {}): Promise<boolean> => {
    const call = notices.then(async () => {
      try {
        await ha.callService("persistent_notification", service, undefined, {
          notification_id: IMPORT_FAILED_NOTIFICATION_ID,
          ...text,
        });
        return true;
      } catch (err) {
        console.warn(`[memory] Could not ${service} the Home Assistant notice: ${String(err)}`);
        return false;
      }
    });
    notices = call;
    return call;
  };
  const clearNotice = async () => {
    clearTimeout(noticeTimer);
    if (!(await notice("dismiss")) && !closed) noticeTimer = setTimeout(clearNotice, retryMs);
  };
  let noticed = false;
  const attempt = async () => {
    try {
      const shodh = shodhUrl
        ? { baseUrl: shodhUrl, apiKey: shodhApiKey, stop: () => {} }
        : await start(shodhStorage!);
      let facts: ImportedFact[];
      try {
        facts = await readShodh(shodh);
      } finally {
        await shodh.stop();
      }
      if (stopped) return;
      const { users, facts: moved, duplicates } = store.importFacts(facts);
      console.log(`[memory] Moved ${moved} facts of ${users} users to the new memory (${duplicates} duplicates)`);
      if (noticed) await clearNotice();
    } catch (err) {
      if (stopped) return;
      console.warn(`[memory] Could not move the earlier memories, trying again later: ${String(err)}`);
      noticed = true;
      await notice("create", IMPORT_FAILED_MESSAGE);
      if (!stopped) timer = setTimeout(attempt, retryMs);
    }
  };
  await attempt();
  const stopTrying = () => {
    stopped = true;
    clearTimeout(timer);
  };
  return {
    stop: () => {
      stopTrying();
      closed = true;
      clearTimeout(noticeTimer);
    },
    startFresh: async () => {
      if (!store.importPending) return false;
      // Written first: if it fails, the memory is still waiting and the tries go on.
      store.importFacts([], true);
      stopTrying();
      console.log("[memory] Started with an empty memory; the earlier memories could not be read");
      await clearNotice();
      return true;
    },
  };
}

/** Delete Shodh's data once the memories have been in their new place long enough. */
export async function removeOldShodhData(store: SqliteMemoryStore, storage: string): Promise<void> {
  const record = store.importRecord();
  if (!record || !existsSync(storage)) return;
  if (Date.now() - Date.parse(record.at) < OLD_DATA_DAYS * 24 * 60 * 60 * 1000) return;
  await fs.rm(storage, { recursive: true, force: true });
  console.log("[memory] Deleted the data of the memory used before");
}
