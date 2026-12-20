import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryCleanupJob } from "./memory-cleanup.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";

describe("MemoryCleanupJob", () => {
  // Only what it may use: it has no way to touch a fact that is in use.
  let memory: IMemoryStore;
  let conversations: IConversationStore;

  beforeEach(() => {
    vi.useFakeTimers();
    memory = {
      removeExpired: vi.fn().mockResolvedValue(0),
    } as unknown as IMemoryStore;

    conversations = {
      cleanupOldConversations: vi.fn().mockReturnValue(0),
      storeMessage: vi.fn(),
      getConversationHistory: vi.fn(),
      close: vi.fn(),
    } as unknown as IConversationStore;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("interval=0 disables the job (start is no-op)", () => {
    const job = new MemoryCleanupJob(memory, conversations, 0);
    job.start();

    // Advance past initial delay — nothing should happen
    vi.advanceTimersByTime(60_000);
    expect(memory.removeExpired).not.toHaveBeenCalled();

    job.stop();
  });

  it("calls cleanupOldConversations during each cycle", async () => {
    (conversations.cleanupOldConversations as ReturnType<typeof vi.fn>).mockReturnValue(5);

    const job = new MemoryCleanupJob(memory, conversations, 6);
    const result = await job.runOnce();

    expect(conversations.cleanupOldConversations).toHaveBeenCalled();
    expect(result.conversationsDeleted).toBe(5);
  });

  it("start() triggers initial run after 30s delay", async () => {
    const job = new MemoryCleanupJob(memory, conversations, 6);
    job.start();

    // Before 30s — nothing runs
    expect(memory.removeExpired).not.toHaveBeenCalled();

    // Advance past initial delay
    await vi.advanceTimersByTimeAsync(30_000);

    expect(memory.removeExpired).toHaveBeenCalled();

    job.stop();
  });

  it("does not run nonstop on an interval longer than a timer can wait", async () => {
    const job = new MemoryCleanupJob(memory, conversations, 1000);
    job.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(conversations.cleanupOldConversations).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 ** 31);
    expect(conversations.cleanupOldConversations).toHaveBeenCalledTimes(2);
    job.stop();
  });

  it("drops expired facts and runs the extra step, and one failing doesn't stop the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const also = vi.fn().mockRejectedValue(new Error("no"));
    const job = new MemoryCleanupJob(memory, conversations, 6, also);
    await job.runOnce();
    expect(memory.removeExpired).toHaveBeenCalledOnce();

    vi.mocked(memory.removeExpired).mockRejectedValue(new Error("disk"));
    await job.runOnce();
    expect(conversations.cleanupOldConversations).toHaveBeenCalledTimes(2);
    expect(also).toHaveBeenCalledTimes(2);
  });
});
