import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryCleanupJob } from "./memory-cleanup.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";
import type { Fact } from "../memory/types.js";

function makeFact(overrides: Partial<Fact> & { id: string; content: string }): Fact {
  return {
    userId: "user-1",
    category: "preference",
    confidence: 0.8,
    createdAt: new Date(),
    confirmedAt: new Date(),
    ...overrides,
  };
}

describe("MemoryCleanupJob", () => {
  let memory: IMemoryStore;
  let conversations: IConversationStore;

  beforeEach(() => {
    vi.useFakeTimers();
    memory = {
      getFacts: vi.fn().mockResolvedValue([]),
      deleteFact: vi.fn().mockResolvedValue(true),
      listUsers: vi.fn().mockResolvedValue(["user-1"]),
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

  it("deletes garbage facts and keeps good ones", async () => {
    const facts: Fact[] = [
      makeFact({ id: "good-1", content: "User prefers warm white in the evening" }),
      makeFact({ id: "bad-1", content: "Kitchen light is currently displaying red" }),
      makeFact({ id: "bad-2", content: "Light was set to blue by the assistant" }),
      makeFact({ id: "bad-3", content: "light.kitchen supports RGBW and color_temp modes" }),
      makeFact({ id: "good-2", content: "User's name is Jure and he lives in Prague" }),
    ];
    (memory.getFacts as ReturnType<typeof vi.fn>).mockResolvedValue(facts);

    const job = new MemoryCleanupJob(memory, conversations, 6);
    const result = await job.runOnce();

    expect(result.usersProcessed).toBe(1);
    expect(result.factsAnalyzed).toBe(5);
    expect(result.factsDeleted).toBe(3);
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "bad-1");
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "bad-2");
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "bad-3");
    expect(memory.deleteFact).not.toHaveBeenCalledWith("user-1", "good-1");
    expect(memory.deleteFact).not.toHaveBeenCalledWith("user-1", "good-2");
  });

  it("interval=0 disables the job (start is no-op)", () => {
    const job = new MemoryCleanupJob(memory, conversations, 0);
    job.start();

    // Advance past initial delay — nothing should happen
    vi.advanceTimersByTime(60_000);
    expect(memory.listUsers).not.toHaveBeenCalled();

    job.stop();
  });

  it("handles empty user set as no-op", async () => {
    (memory.listUsers as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const job = new MemoryCleanupJob(memory, conversations, 6);
    const result = await job.runOnce();

    expect(result.usersProcessed).toBe(0);
    expect(result.factsAnalyzed).toBe(0);
    expect(result.factsDeleted).toBe(0);
    expect(memory.getFacts).not.toHaveBeenCalled();
  });

  it("calls cleanupOldConversations during each cycle", async () => {
    (conversations.cleanupOldConversations as ReturnType<typeof vi.fn>).mockReturnValue(5);

    const job = new MemoryCleanupJob(memory, conversations, 6);
    const result = await job.runOnce();

    expect(conversations.cleanupOldConversations).toHaveBeenCalled();
    expect(result.conversationsDeleted).toBe(5);
  });

  it("start() triggers initial run after 30s delay", async () => {
    const facts: Fact[] = [
      makeFact({ id: "bad-1", content: "Light is currently on right now in kitchen" }),
    ];
    (memory.getFacts as ReturnType<typeof vi.fn>).mockResolvedValue(facts);

    const job = new MemoryCleanupJob(memory, conversations, 6);
    job.start();

    // Before 30s — nothing runs
    expect(memory.listUsers).not.toHaveBeenCalled();

    // Advance past initial delay
    await vi.advanceTimersByTimeAsync(30_000);

    expect(memory.listUsers).toHaveBeenCalled();
    expect(memory.getFacts).toHaveBeenCalledWith("user-1");

    job.stop();
  });

  it("leaves facts alone whatever their confidence, which was checked when they were stored", async () => {
    vi.mocked(memory.getFacts).mockResolvedValue([
      makeFact({ id: "low", content: "User prefers bedroom temperature 18-20°C", confidence: 0.05 }),
    ]);
    await new MemoryCleanupJob(memory, conversations, 6).runOnce();
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("drops expired facts and runs the extra step, and one failing doesn't stop the rest", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const also = vi.fn().mockRejectedValue(new Error("no"));
    const job = new MemoryCleanupJob(memory, conversations, 6, also);
    await job.runOnce();
    expect(memory.removeExpired).toHaveBeenCalledOnce();

    vi.mocked(memory.listUsers).mockRejectedValue(new Error("not been moved"));
    await job.runOnce();
    expect(conversations.cleanupOldConversations).toHaveBeenCalledTimes(2);
    expect(also).toHaveBeenCalledTimes(2);
  });

  it("never logs what a fact says", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(memory.getFacts).mockResolvedValue([
      makeFact({ id: "bad", content: "Kitchen light is currently displaying red" }),
    ]);
    await new MemoryCleanupJob(memory, conversations, 6).runOnce();
    expect(memory.deleteFact).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain("displaying red");
  });

  it("continues processing remaining users when one fails", async () => {
    (memory.listUsers as ReturnType<typeof vi.fn>).mockResolvedValue(["user-fail", "user-ok"]);
    (memory.getFacts as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("disk error"))
      .mockResolvedValueOnce([
        makeFact({ id: "good-1", userId: "user-ok", content: "User prefers dim lights in bedroom" }),
      ]);

    const job = new MemoryCleanupJob(memory, conversations, 6);
    const result = await job.runOnce();

    // user-fail failed, user-ok succeeded
    expect(result.usersProcessed).toBe(1);
    expect(result.factsAnalyzed).toBe(1);
  });
});
