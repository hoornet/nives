import { Router, Request, Response } from "express";
import { z } from "zod";
import multer from "multer";
import type { IChatEngine } from "../llm/interface.js";
import { givesSecret } from "../llm/log-input.js";
import { loggableError, providerMessage, providerStatus, publicErrorMessage } from "../llm/provider-error.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";
import type { ISttService } from "../stt/stt-service.js";
import type { ITtsService } from "../tts/tts-service.js";
import { createEmptyBucketCheck, mergeMemoryInto } from "../memory/shared-memory.js";

/**
 * Limits for the one multipart endpoint this server has (`POST /api/stt`).
 *
 * `fieldArrayIndexLimit` is the fix for GHSA-535w-7cp7-47q4, and it is not
 * optional: multer defaults it to Infinity and only enforces it when the key is
 * actually present, so being on 2.3.0 without it changes nothing. This server
 * was already on 2.3.0 and therefore raised no Dependabot alert at all, while
 * being exactly as exposed as one still on 2.2.0.
 *
 * A field name like `items[4294967294]` otherwise makes append-field allocate a
 * maximum-length sparse array, and a second field on the same base then walks
 * its whole length — one request, and the process stops answering anything.
 *
 * Zero, because this endpoint takes `audio` and `language` and nothing else.
 * No field name we send contains a bracket, so any index at all is an attack
 * rather than a caller we would break.
 */
export const UPLOAD_LIMITS = {
  fileSize: 25 * 1024 * 1024,
  fieldArrayIndexLimit: 0,
} as const;

const upload = multer({ storage: multer.memoryStorage(), limits: { ...UPLOAD_LIMITS } });

// Request validation schemas
export const ChatRequestSchema = z.object({
  message: z.string().min(1, "Message is required"),
  // JSON callers send an explicit null for "no value" at least as often as
  // they omit the key — HA's conversation.process without a conversation_id
  // arrives as `"conversationId": null` (#63). `.optional()`/`.default()`
  // only cover ABSENT, so both fields accept null and normalize it here.
  userId: z
    .string()
    .nullish()
    .transform((v) => v ?? "default"),
  conversationId: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  isVoice: z.boolean().default(false),
  // Whether someone signed in to Home Assistant asks. Missing from an integration
  // older than this server, so until Home Assistant restarts nobody counts as that.
  signedIn: z.boolean().default(false),
  customPrompt: z.string().optional(),
  // The caller's UI language (e.g. "sl", "en-US") — in the add-on this is the
  // Assist pipeline's language. A tie-breaker hint only: the language of the
  // user's actual words always wins.
  language: z.string().max(35).optional(),
  // Optional images for vision-capable models. Each is a data URL
  // ("data:image/jpeg;base64,…") or a plain https URL. Forwarded to the model
  // as image content; ignored by text-only models.
  images: z.array(z.string()).optional(),
});

const HouseholdSchema = z.object({
  userId: z.string().trim().min(1).max(200),
  sharedMemory: z.boolean(),
});

const AddFactSchema = z.object({
  content: z.string().min(1, "Fact content is required"),
  category: z.enum([
    "baseline",
    "preference",
    "identity",
    "device",
    "pattern",
    "correction",
  ]),
});

/**
 * Remembers the last persona we announced, so a per-request log line doesn't
 * repeat on every message — it appears once, and again whenever it changes.
 */
let lastPersonaSignature = "";

/**
 * Say out loud which persona a request will actually run with, and where it
 * came from.
 *
 * A `customPrompt` sent with the request overrides the add-on's own Custom
 * Prompt option (CUSTOM_PROMPT). Since 2.4.23 the integration's conversation
 * agent no longer sends one — its duplicate persona field was removed after
 * two fields with one invisible winner cost a reporter and me several days
 * on nives#54 — so for ordinary chat the add-on option is simply the one in
 * effect. Per-request prompts still arrive from the AI Task entity (its
 * fixed task-mode prompt) and from API clients, which is why this logging
 * stays: the override path exists, it just has no user-facing duplicate.
 *
 * Exported for testing.
 */
export function describePersonaSource(
  requestPrompt?: string,
  serverDefault?: string
): string {
  const fromRequest = Boolean(requestPrompt?.trim());
  const fromServer = Boolean(serverDefault?.trim());
  const text = (fromRequest ? requestPrompt : fromServer ? serverDefault : "") ?? "";
  const flat = text.replace(/\s+/g, " ").trim();
  const preview = flat ? `: "${flat.slice(0, 60)}${flat.length > 60 ? "…" : ""}"` : "";

  if (fromRequest && fromServer) {
    return `custom prompt sent with the request${preview} — NOTE: the add-on's Custom Prompt option is also set and is overridden for this request`;
  }
  if (fromRequest) return `custom prompt sent with the request${preview}`;
  if (fromServer) return `custom prompt from the add-on configuration${preview}`;
  return "built-in default identity (no custom prompt set anywhere)";
}

function logPersonaSource(requestPrompt?: string, serverDefault?: string): void {
  const signature = describePersonaSource(requestPrompt, serverDefault);
  if (signature === lastPersonaSignature) return;
  lastPersonaSignature = signature;
  console.log(`[persona] ${signature}`);
}

/**
 * The capabilities half of /api/health.
 *
 * The HA integration reads these to decide whether to register speech-to-text
 * and text-to-speech entities at all — an entity that would answer every
 * request with a 501 is worse than no entity, because it still appears as a
 * choice in the Assist pipeline.
 *
 * A voice speaks one language. Naming it lets the integration advertise
 * exactly that language, instead of offering itself for pipelines whose words
 * the configured voice would read with the wrong phonetics. The language is
 * reported only alongside a voice that can speak it: a language with no voice
 * behind it would have the integration advertise a capability that answers 501.
 */
export function healthCapabilities(
  stt?: unknown,
  tts?: unknown,
  ttsLanguage?: string
): { stt: boolean; tts: boolean; ttsLanguage: string | null } {
  const canSpeak = Boolean(tts);
  return {
    stt: Boolean(stt),
    tts: canSpeak,
    ttsLanguage: canSpeak ? ttsLanguage?.trim() || null : null,
  };
}

/** `userMessage` only for a failure at the AI provider: Assist says it to the user instead of "HTTP 500". */
const chatFailure = (error: unknown) => ({ error: publicErrorMessage(error), userMessage: providerMessage(error) });

export function createRouter(
  llm: IChatEngine,
  memory: IMemoryStore,
  version: string = "0.0.0",
  defaultCustomPrompt?: string,
  conversations?: IConversationStore,
  stt?: ISttService,
  tts?: ITtsService,
  ttsLanguage?: string,
  mergeMarkerPath?: string
): Router {
  const router = Router();
  const checkEmptyBucket = createEmptyBucketCheck(memory);

  /**
   * POST /api/chat
   * Main chat endpoint - send a message, get an AI response.
   * Uses streaming internally for faster processing, returns complete response.
   */
  router.post("/chat", async (req: Request, res: Response) => {
    try {
      const parsed = ChatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid request",
          details: parsed.error.issues,
        });
      }

      logPersonaSource(parsed.data.customPrompt, defaultCustomPrompt);
      void checkEmptyBucket(parsed.data.userId);

      // Use streaming internally (no callback = just faster processing)
      const response = await llm.chat({
        ...parsed.data,
        customPrompt: parsed.data.customPrompt ?? defaultCustomPrompt,
      });
      res.json(response);
    } catch (error) {
      console.error("Chat error:", loggableError(error));
      if (providerStatus(error) === 402) {
        return res.status(402).json({ error: "usage_limit_reached" });
      }
      res.status(500).json(chatFailure(error));
    }
  });

  /**
   * POST /api/chat/stream
   * Streaming chat endpoint using Server-Sent Events (SSE).
   * Sends text chunks as they arrive, then final response.
   */
  router.post("/chat/stream", async (req: Request, res: Response) => {
    try {
      const parsed = ChatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid request",
          details: parsed.error.issues,
        });
      }

      logPersonaSource(parsed.data.customPrompt, defaultCustomPrompt);
      void checkEmptyBucket(parsed.data.userId);

      // Set up SSE headers
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      // Stream to the client as the reply is produced. Three event kinds:
      //   turn   — a new assistant message begins (one per model turn)
      //   chunk  — text of the current message
      //   status — the server's heads-up before a long batch of tool calls;
      //            shown to the person waiting, never part of the reply
      // followed by `done` with the complete response as /api/chat returns it.
      const send = (event: string, data: unknown) =>
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const response = await llm.chat(
        {
          ...parsed.data,
          customPrompt: parsed.data.customPrompt ?? defaultCustomPrompt,
        },
        {
          onTurn: () => send("turn", {}),
          onChunk: (chunk: string) => send("chunk", { text: chunk }),
          onStatus: (text: string) => send("status", { text }),
        }
      );

      // Send final complete response
      res.write(`event: done\ndata: ${JSON.stringify(response)}\n\n`);
      res.end();
    } catch (error) {
      console.error("Chat stream error:", loggableError(error));
      if (providerStatus(error) === 402) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: "usage_limit_reached" })}\n\n`);
        res.end();
        return;
      }
      res.write(`event: error\ndata: ${JSON.stringify(chatFailure(error))}\n\n`);
      res.end();
    }
  });

  /**
   * GET /api/memory/:userId
   * Get all facts stored for a user
   */
  router.get("/memory/:userId", async (req: Request, res: Response) => {
    try {
      const userId = req.params.userId as string;
      const facts = await memory.getFacts(userId);
      res.json({
        userId,
        factCount: facts.length,
        facts,
      });
    } catch (error) {
      console.error("Memory fetch error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * POST /api/memory/:userId/facts
   * Manually add a fact for a user
   */
  router.post("/memory/:userId/facts", async (req: Request, res: Response) => {
    try {
      const userId = req.params.userId as string;
      const parsed = AddFactSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid request",
          details: parsed.error.issues,
        });
      }

      const { content, category } = parsed.data;
      // The same promise as in conversation and on the memory page.
      if (givesSecret(content)) {
        return res.status(422).json({ error: "Codes, PINs and passwords are not saved" });
      }
      const id = await memory.addFactIfNew(userId, content, category);

      if (id) {
        res.status(201).json({ id, message: "Fact added" });
      } else {
        res.status(200).json({ message: "Fact already exists" });
      }
    } catch (error) {
      console.error("Add fact error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * POST /api/memory/:userId/merge
   * One-time copy of every other user's facts into this user's memory,
   * skipping duplicates and leaving the sources untouched (nives#65). The
   * integration calls it on setup when shared memory is on.
   */
  router.post("/memory/:userId/merge", async (req: Request, res: Response) => {
    try {
      const userId = req.params.userId as string;
      // While earlier memories still wait to be moved here there is nothing to
      // merge yet, and the integration asks only once per setup.
      if (memory.importPending) {
        void memory
          .whenImported()
          .then(() => mergeMemoryInto(userId, memory, mergeMarkerPath))
          .catch((err) => console.error("Memory merge error:", err));
        return res.json({ merged: 0, waiting: true });
      }
      res.json(await mergeMemoryInto(userId, memory, mergeMarkerPath));
    } catch (error) {
      console.error("Memory merge error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * PUT /api/household
   * The integration says, on every setup, which memory is the household's and
   * whether shared memory is on. The memory page shows that one to everyone.
   */
  router.put("/household", (req: Request, res: Response) => {
    const parsed = HouseholdSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
    }
    memory.setHousehold?.(parsed.data);
    res.json({ ok: true });
  });

  /**
   * DELETE /api/memory/:userId
   * Clear all facts for a user
   */
  router.delete("/memory/:userId", async (req: Request, res: Response) => {
    try {
      const userId = req.params.userId as string;
      const deleted = await memory.clearUserFacts(userId);
      res.json({
        message: `Cleared ${deleted} facts for user ${userId}`,
        deleted,
      });
    } catch (error) {
      console.error("Clear memory error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * DELETE /api/memory/:userId/facts/:factId
   * Delete a specific fact
   */
  router.delete(
    "/memory/:userId/facts/:factId",
    async (req: Request, res: Response) => {
      try {
        const userId = req.params.userId as string;
        const factId = req.params.factId as string;
        const deleted = await memory.deleteFact(userId, factId);

        if (deleted) {
          res.json({ message: "Fact deleted" });
        } else {
          res.status(404).json({ error: "Fact not found" });
        }
      } catch (error) {
        console.error("Delete fact error:", error);
        const message = error instanceof Error ? error.message : "Unknown error";
        res.status(500).json({ error: message });
      }
    }
  );

  /**
   * GET /api/admin/conversations
   * Admin endpoint: lists all known users and their conversation summaries.
   */
  router.get("/admin/conversations", async (_req: Request, res: Response) => {
    if (!conversations) {
      return res.status(501).json({ error: "Conversation store not available" });
    }

    try {
      const users = conversations.getKnownUsers();
      const result = await Promise.all(
        users.map(async (userId) => ({
          userId,
          conversations: await conversations!.listConversations(userId),
        }))
      );
      res.json(result);
    } catch (error) {
      console.error("Admin conversations error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * GET /api/conversations/:userId
   * List all conversations for a user
   */
  router.get("/conversations/:userId", async (req: Request, res: Response) => {
    if (!conversations) {
      return res.status(501).json({ error: "Conversation store not available" });
    }

    try {
      const userId = req.params.userId as string;
      const list = await conversations.listConversations(userId);
      res.json(list);
    } catch (error) {
      console.error("List conversations error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * GET /api/conversations/:userId/:conversationId
   * Get full conversation history
   */
  router.get("/conversations/:userId/:conversationId", async (req: Request, res: Response) => {
    if (!conversations) {
      return res.status(501).json({ error: "Conversation store not available" });
    }

    try {
      const conversationId = req.params.conversationId as string;
      const messages = await conversations.getConversationHistory(conversationId, 20);
      res.json({ conversationId, messages });
    } catch (error) {
      console.error("Get conversation error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * DELETE /api/conversations/:userId/:conversationId
   * Delete a conversation
   */
  router.delete("/conversations/:userId/:conversationId", async (req: Request, res: Response) => {
    if (!conversations) {
      return res.status(501).json({ error: "Conversation store not available" });
    }

    try {
      const conversationId = req.params.conversationId as string;
      const deleted = await conversations.deleteConversation(conversationId);

      if (deleted > 0) {
        res.json({ message: `Deleted ${deleted} messages`, deleted });
      } else {
        res.status(404).json({ error: "Conversation not found" });
      }
    } catch (error) {
      console.error("Delete conversation error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ error: message });
    }
  });

  /**
   * POST /api/stt
   * Transcribe audio to text using Whisper (HomeMind App only).
   * Accepts multipart/form-data with an "audio" field.
   * Returns 501 when STT_PROVIDER is not configured.
   */
  router.post("/stt", upload.single("audio"), async (req: Request, res: Response) => {
    if (!stt) {
      return res.status(501).json({ error: "STT is not enabled on this server" });
    }

    if (!req.file) {
      return res.status(400).json({ error: "No audio file provided (field name: audio)" });
    }

    try {
      const { buffer, mimetype, originalname } = req.file;
      const language = typeof req.body.language === "string" && req.body.language ? req.body.language : undefined;
      const text = await stt.transcribe(buffer, mimetype, originalname || "audio.webm", language);
      res.json({ text });
    } catch (error) {
      // The service has already logged the attempts and the provider's answer;
      // dumping the error object here only repeated it with every header.
      const message = publicErrorMessage(error);
      res.status(500).json({ error: message });
    }
  });

  /**
   * POST /api/tts
   * Synthesize text to speech (HomeMind App only).
   * Accepts JSON { text, language? } and returns audio/mpeg.
   * Returns 501 when TTS_PROVIDER is not configured.
   */
  router.post("/tts", async (req: Request, res: Response) => {
    if (!tts) {
      return res.status(501).json({ error: "TTS is not enabled on this server" });
    }

    const { text, language } = req.body;
    if (typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ error: "text is required" });
    }

    try {
      const audio = await tts.synthesize(text, language);
      res.setHeader("Content-Type", "audio/mpeg");
      res.send(audio);
    } catch (error) {
      console.error("TTS error:", loggableError(error));
      const message = publicErrorMessage(error);
      res.status(500).json({ error: message });
    }
  });

  /**
   * GET /api/health
   * Health check endpoint
   */
  router.get("/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      version,
      memoryBackend: "sqlite",
      ...healthCapabilities(stt, tts, ttsLanguage),
    });
  });

  return router;
}
