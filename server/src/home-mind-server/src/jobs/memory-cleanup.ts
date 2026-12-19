/**
 * Periodic memory cleanup job.
 * Runs everyone's facts through the garbage patterns and deletes matches,
 * then drops replaced facts and conversations that have been kept long enough.
 */

import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";
import { matchesGarbagePattern } from "../memory/fact-patterns.js";

export interface CleanupResult {
  usersProcessed: number;
  factsAnalyzed: number;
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

    const intervalMs = this.intervalHours * 60 * 60 * 1000;

    console.log(`[cleanup] Memory cleanup scheduled every ${this.intervalHours}h`);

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
    const result: CleanupResult = {
      usersProcessed: 0,
      factsAnalyzed: 0,
      factsDeleted: 0,
      conversationsDeleted: 0,
    };

    let users: string[] = [];
    try {
      users = await this.memory.listUsers();
      await this.memory.removeExpired();
    } catch (err) {
      console.warn(`[cleanup] Skipping the facts this time: ${String(err)}`);
    }

    for (const userId of users) {
      try {
        const facts = await this.memory.getFacts(userId);
        result.factsAnalyzed += facts.length;

        for (const fact of facts) {
          // Not by confidence: that was checked before the fact was stored.
          const reason = matchesGarbagePattern(fact.content);
          if (reason) {
            const deleted = await this.memory.deleteFact(userId, fact.id);
            if (deleted) {
              result.factsDeleted++;
              console.log(`[cleanup] Deleted a fact for ${userId}: ${reason}`);
            }
          }
        }

        result.usersProcessed++;
      } catch (err) {
        console.error("[cleanup] Failed to clean facts for %s:", userId, err);
      }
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
      `[cleanup] Done: ${result.usersProcessed} users, ` +
        `${result.factsAnalyzed} facts analyzed, ${result.factsDeleted} deleted, ` +
        `${result.conversationsDeleted} stale conversation messages removed`
    );

    return result;
  }
}
