/**
 * Long-term memory: the facts Nives knows, kept apart per user id.
 * Conversation history is handled separately by IConversationStore.
 */

import type { ExtractedFact, Fact, FactCategory, ReplacedFact } from "./types.js";

/** How a fact got here: from a conversation, by hand, or from another memory. */
export type FactSource = "learned" | "typed" | "merged" | "migrated";

export interface IMemoryStore {
  /** Every fact, oldest first. */
  getFacts(userId: string): Promise<Fact[]>;
  /**
   * The facts for a prompt: all of them if they fit, else the best match for
   * `message`. Never one that gives a code or password; `getFacts` has those too.
   */
  getFactsWithinTokenLimit(userId: string, maxTokens: number, message: string): Promise<Fact[]>;
  /**
   * Store the facts and hide the ones they replace, all or nothing. A fact that
   * is already there is confirmed instead. Returns the id of each.
   */
  addFacts(userId: string, facts: ExtractedFact[], source?: FactSource): Promise<string[]>;
  /** Store one typed-in fact; null if it was already there. */
  addFactIfNew(userId: string, content: string, category: FactCategory): Promise<string | null>;
  /**
   * Delete a fact, in use or hidden, with every copy of it and the earlier
   * versions they replaced. False means there is no such fact; a delete that
   * failed throws.
   */
  deleteFact(userId: string, factId: string): Promise<boolean>;
  /**
   * Forget a fact so that it can be put back from the memory page for a while:
   * it is hidden like a replaced one, and deleted with those. False means there
   * is no such fact.
   */
  hideFact(userId: string, factId: string): Promise<boolean>;
  /** The facts that are hidden and still kept, replaced or forgotten, the most recent first. */
  getReplaced(userId: string): Promise<ReplacedFact[]>;
  /** Delete hidden, replaced facts with this content. */
  deleteReplaced(userId: string, content: string): Promise<void>;
  /** Delete everything; returns how many facts there were. */
  clearUserFacts(userId: string): Promise<number>;

  /** A point in time to ask `goneSince` about. */
  mark(): number;
  /**
   * The facts deleted since `mark`, so that something learned from before can't
   * bring them back. Null: the whole memory was cleared or moved in meanwhile,
   * or still has to be, and nothing from before may be stored.
   */
  goneSince(userId: string, mark: number): string[] | null;
  /** Memories from an earlier version still have to be moved here; until then nothing can be read or stored. */
  readonly importPending: boolean;
  /** Resolves once they are here; at once if there is nothing to wait for. */
  whenImported(): Promise<void>;

  /**
   * Note which memory the integration uses for the whole house, and whether each
   * Home Assistant user has one of their own as well. The memory page reads it.
   */
  setHousehold?(household: { userId: string; sharedMemory: boolean }): void;

  /** Every user id that has facts. */
  listUsers(): Promise<string[]>;
  /** Drop replaced facts that have been kept long enough; returns how many. */
  removeExpired(): Promise<number>;
  close(): void;
}
