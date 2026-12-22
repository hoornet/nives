export type FactCategory =
  | "baseline" // Sensor normal values ("NOx 100ppm is normal")
  | "preference" // User preferences ("prefers 22°C")
  | "identity" // User info ("name is Alex")
  | "device" // Device nicknames ("main light = light.wled_kitchen")
  | "pattern" // Routines ("usually home by 6pm")
  | "correction"; // Corrections ("actually X, not Y")

export interface Fact {
  id: string;
  userId: string;
  content: string;
  category: FactCategory;
  confidence: number;
  createdAt: Date;
  /** When it was last told, which is later than createdAt if it came up again. */
  confirmedAt: Date;
}

export interface ExtractedFact {
  content: string;
  category: FactCategory;
  confidence?: number; // 0.0–1.0, how confident the LLM is this is a lasting fact
  replaces?: string[]; // IDs of existing facts this one supersedes
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  userId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: Date;
}

export interface ConversationSummary {
  conversationId: string;
  lastMessage: string;
  lastMessageAt: Date;
  messageCount: number;
}

export interface IConversationStore {
  storeMessage(
    conversationId: string,
    userId: string,
    role: "user" | "assistant",
    content: string
  ): string;
  getConversationHistory(
    conversationId: string,
    limit?: number
  ): ConversationMessage[] | Promise<ConversationMessage[]>;
  listConversations(
    userId: string
  ): ConversationSummary[] | Promise<ConversationSummary[]>;
  deleteConversation(conversationId: string): number | Promise<number>;
  getKnownUsers(): string[];
  cleanupOldConversations(hoursOld?: number): number | Promise<number>;
  close(): void;
}

/** A fact another one replaced, or one that was forgotten, kept hidden for a while. */
export interface ReplacedFact {
  id: string;
  content: string;
  category: FactCategory;
  replacedAt: Date;
  /** Someone asked to forget it; nothing took its place. */
  forgotten: boolean;
  /** What replaced it, while that is still there. */
  replacedBy?: string;
  /** The id of that fact. */
  replacedById?: string;
}
