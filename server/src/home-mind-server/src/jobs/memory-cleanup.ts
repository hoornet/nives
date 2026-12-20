/**
 * Periodic memory cleanup job.
 * Drops replaced facts and conversations that have been kept long enough. It
 * never judges a fact that is in use: that happens before one is learned.
 */

import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";

export interface CleanupResult {
  factsDeleted: number;
  conversationsDeleted: number;
}

export class MemoryCleanupJob {
  private timer: NodeJS.Timeout | null = null;
  private initialDelay: NodeJS.Timeout | null = null;

  constructor(
    private memory: IMemoryStore,
    private conversations: IConversationStore,
    private intervalHours: number,
    /** More to do at the end of each run. */
    private also: () => Promise<void> = async () => {}
  ) {}

  /**
   * Start the periodic cleanup. First run after 30s delay, then every intervalHours.
   * No-op if intervalHours is 0 (disabled).
   */
  start(): void {
    if (this.intervalHours <= 0) {
      console.log("[cleanup] Memory cleanup disabled (interval = 0)");
      return;
    }

    // The longest a timer can wait: Node takes anything above for 1 ms.
    const hours = Math.min(this.intervalHours, 596);
    const intervalMs = hours * 60 * 60 * 1000;

    console.log(`[cleanup] Memory cleanup scheduled every ${hours}h`);

    // Initial run after 30s (let server fully start)
    this.initialDelay = setTimeout(() => {
      this.runOnce().catch((err) => {
        console.error("[cleanup] Initial cleanup failed:", err);
      });

      // Then repeat on interval
      this.timer = setInterval(() => {
        this.runOnce().catch((err) => {
          console.error("[cleanup] Periodic cleanup failed:", err);
        });
      }, intervalMs);
    }, 30_000);
  }

  stop(): void {
    if (this.initialDelay) {
      clearTimeout(this.initialDelay);
      this.initialDelay = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(): Promise<CleanupResult> {
    const result: CleanupResult = { factsDeleted: 0, conversationsDeleted: 0 };

    try {
      result.factsDeleted = await this.memory.removeExpired();
    } catch (err) {
      console.error("[cleanup] Failed to delete replaced facts:", err);
    }

    // Clean up stale conversations
    try {
      result.conversationsDeleted = await this.conversations.cleanupOldConversations();
    } catch (err) {
      console.error("[cleanup] Failed to clean old conversations:", err);
    }

    try {
      await this.also();
    } catch (err) {
      console.error("[cleanup] Failed to clean up old data:", err);
    }

    console.log(
      `[cleanup] Done: ${result.factsDeleted} replaced facts and ` +
        `${result.conversationsDeleted} stale conversation messages removed`
    );

    return result;
  }
}
