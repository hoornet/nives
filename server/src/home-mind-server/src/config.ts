import { z } from "zod";

const ConfigSchema = z
  .object({
    // Server
    port: z.coerce.number().default(3100),
    // The memory page in Home Assistant's sidebar (page/app.ts). Only the add-on
    // sets it: the page trusts the Supervisor to say who is signed in.
    pagePort: z.coerce.number().int().min(1).max(65535).optional(),
    logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),

    // LLM
    llmProvider: z.enum(["anthropic", "openai", "ollama"]).default("anthropic"),
    llmModel: z.string().default("claude-haiku-5-5"),
    anthropicApiKey: z.string().optional(),
    openaiApiKey: z.string().optional(),
    openaiBaseUrl: z.string().url().optional(),

    // OpenAI fact-extractor tuning (applies only to OpenAIFactExtractor — chat
    // returns free-form text and ignores these). Some OpenAI-compatible
    // providers (notably qwen3.6:27b via Ollama) emit empty content unless
    // JSON mode is requested; some local models need a larger output budget.
    openaiResponseFormat: z.enum(["json_object"]).optional(),
    openaiMaxTokens: z.coerce.number().int().positive().optional(),
    // Ceiling on a single reply, for both engines. Reasoning models spend this
    // budget thinking before they answer, so a tight cap can truncate a reply
    // that had barely started.
    maxOutputTokens: z.coerce.number().int().positive().optional(),
    // How much a reasoning model thinks before it answers, sent as
    // `reasoning_effort` on OpenAI-compatible calls (chat and fact extraction).
    // That thinking is spent from the output cap above, so voice turns want it
    // low. Unset sends nothing and leaves the model on its own default.
    reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high"]).optional(),

    // Ollama
    ollamaBaseUrl: z.string().url().optional(),

    // Home Assistant
    haUrl: z.string().url("HA_URL must be a valid URL"),
    haToken: z.string().min(1, "HA_TOKEN is required"),
    haSkipTlsVerify: z
      .string()
      .transform((v) => v === "true")
      // zod 4: .default() hands the value back untouched, so "false" would come
      // out as a truthy string. .prefault() runs it through the transform.
      .prefault("false"),

    // Long-term memory
    memoryDbPath: z.string().default("/data/memory.db"),
    // Where memories from before the move to memoryDbPath are: the data folder
    // of Shodh Memory, which the server then starts itself, or the address of
    // one that is running. Read once, see memory/shodh-import.ts.
    shodhStorage: z.string().optional(),
    shodhUrl: z.string().url().optional(),
    shodhApiKey: z.string().optional(),
    memoryTokenLimit: z.coerce.number().default(3000),
    memoryCleanupIntervalHours: z.coerce.number().min(0).default(6),

    // Conversation history
    conversationStorage: z.enum(["memory", "sqlite"]).default("memory"),
    conversationDbPath: z.string().default("/data/conversations.db"),

    // Custom prompt
    customPrompt: z.string().optional(),

    // Per-entity device capability overrides (JSON, for devices with incorrect HA-reported modes)
    deviceOverrides: z.string().optional(),

    // Comma-separated entity domains to keep in the home layout, which ships
    // in every system prompt. "all" keeps everything (the previous behaviour).
    layoutDomains: z.string().optional(),

    // Build the layout from the entities exposed to Assist instead of guessing
    // by domain. Needs the websocket API; falls back to layoutDomains.
    layoutFromExposed: z
      .string()
      .transform((v) => v !== "false")
      .prefault("true"),

    // Bound the tools to the entities exposed to Assist, the way Home
    // Assistant's own agent does. "false" lets them reach the whole house.
    toolsFromExposed: z
      .string()
      .transform((v) => v !== "false")
      .prefault("true"),

    // App / API access
    corsOrigins: z.string().optional(), // Comma-separated origins, e.g. "http://localhost:5173,https://app.example.com"
    apiToken: z.string().optional(), // Bearer token for API auth (when unset, no auth enforced)

    // Speech-to-text (for HomeMind App)
    sttProvider: z.enum(["openai", "none"]).default("none"),
    sttApiKey: z.string().optional(), // Overrides openaiApiKey for STT; falls back to openaiApiKey if unset
    sttBaseUrl: z.string().url().optional(), // Custom Whisper-compatible endpoint
    sttModel: z.string().default("whisper-1"),

    // Text-to-speech (for HomeMind App)
    ttsProvider: z.enum(["openai", "none"]).default("none"),
    ttsApiKey: z.string().optional(), // Overrides openaiApiKey for TTS; falls back to openaiApiKey if unset
    ttsBaseUrl: z.string().url().optional(), // Custom OpenAI-compatible TTS endpoint
    ttsModel: z.string().default("tts-1"),
    ttsVoice: z.string().default("alloy"),
    // The language the configured voice actually speaks, as a BCP-47 code
    // ("sl", "en"). Optional: unset means "unknown", and the HA integration
    // then falls back to advertising its full supported list.
    ttsLanguage: z.string().optional(),
    // The gender of the configured voice. Not cosmetic: many languages inflect
    // the first person for the speaker's gender, so this decides how the model
    // must write about itself. Optional — unset means "don't say anything about
    // it", which is right for text-only setups and for voices we haven't
    // classified.
    ttsVoiceGender: z.enum(["female", "male"]).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.llmProvider === "anthropic" && !data.anthropicApiKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "ANTHROPIC_API_KEY is required when LLM_PROVIDER is anthropic",
        path: ["anthropicApiKey"],
      });
    }
    if (data.llmProvider === "openai" && !data.openaiApiKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "OPENAI_API_KEY is required when LLM_PROVIDER is openai",
        path: ["openaiApiKey"],
      });
    }
  });

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(): Config {
  // Treat empty strings as undefined for optional fields
  const emptyToUndefined = (v: string | undefined) =>
    v === "" ? undefined : v;

  const result = ConfigSchema.safeParse({
    port: process.env.PORT,
    pagePort: emptyToUndefined(process.env.PAGE_PORT),
    logLevel: emptyToUndefined(process.env.LOG_LEVEL),
    llmProvider: emptyToUndefined(process.env.LLM_PROVIDER),
    llmModel: emptyToUndefined(process.env.LLM_MODEL),
    anthropicApiKey: emptyToUndefined(process.env.ANTHROPIC_API_KEY),
    openaiApiKey: emptyToUndefined(process.env.OPENAI_API_KEY),
    openaiBaseUrl: emptyToUndefined(process.env.OPENAI_BASE_URL),
    openaiResponseFormat: emptyToUndefined(process.env.OPENAI_RESPONSE_FORMAT),
    openaiMaxTokens: emptyToUndefined(process.env.OPENAI_MAX_TOKENS),
    // OPENAI_MAX_TOKENS was documented as the way to raise this and only ever
    // reached the fact extractor, so it is honoured here too rather than
    // quietly ignored.
    maxOutputTokens: emptyToUndefined(process.env.MAX_OUTPUT_TOKENS || process.env.OPENAI_MAX_TOKENS),
    reasoningEffort: emptyToUndefined(process.env.REASONING_EFFORT),
    ollamaBaseUrl: emptyToUndefined(process.env.OLLAMA_BASE_URL),
    haUrl: process.env.HA_URL,
    haToken: process.env.HA_TOKEN,
    haSkipTlsVerify: process.env.HA_SKIP_TLS_VERIFY,
    memoryDbPath: emptyToUndefined(process.env.MEMORY_DB_PATH),
    // Only the source that is read may ever be deleted.
    shodhStorage: process.env.SHODH_URL ? undefined : emptyToUndefined(process.env.SHODH_STORAGE),
    shodhUrl: emptyToUndefined(process.env.SHODH_URL),
    shodhApiKey: emptyToUndefined(process.env.SHODH_API_KEY),
    memoryTokenLimit: process.env.MEMORY_TOKEN_LIMIT,
    memoryCleanupIntervalHours: emptyToUndefined(process.env.MEMORY_CLEANUP_INTERVAL_HOURS),
    conversationStorage: emptyToUndefined(process.env.CONVERSATION_STORAGE),
    conversationDbPath: emptyToUndefined(process.env.CONVERSATION_DB_PATH),
    customPrompt: emptyToUndefined(process.env.CUSTOM_PROMPT),
    deviceOverrides: emptyToUndefined(process.env.DEVICE_OVERRIDES),
    layoutDomains: emptyToUndefined(process.env.LAYOUT_DOMAINS),
    layoutFromExposed: emptyToUndefined(process.env.LAYOUT_FROM_EXPOSED),
    toolsFromExposed: emptyToUndefined(process.env.TOOLS_FROM_EXPOSED),
    corsOrigins: emptyToUndefined(process.env.CORS_ORIGINS),
    apiToken: emptyToUndefined(process.env.API_TOKEN),
    sttProvider: emptyToUndefined(process.env.STT_PROVIDER),
    sttApiKey: emptyToUndefined(process.env.STT_API_KEY),
    sttBaseUrl: emptyToUndefined(process.env.STT_BASE_URL),
    sttModel: emptyToUndefined(process.env.STT_MODEL),
    ttsProvider: emptyToUndefined(process.env.TTS_PROVIDER),
    ttsApiKey: emptyToUndefined(process.env.TTS_API_KEY),
    ttsBaseUrl: emptyToUndefined(process.env.TTS_BASE_URL),
    ttsModel: emptyToUndefined(process.env.TTS_MODEL),
    ttsVoice: emptyToUndefined(process.env.TTS_VOICE),
    ttsLanguage: emptyToUndefined(process.env.TTS_LANGUAGE),
    ttsVoiceGender: emptyToUndefined(process.env.TTS_VOICE_GENDER),
  });

  if (!result.success) {
    console.error("Configuration errors:");
    for (const error of result.error.issues) {
      console.error(`  - ${error.path.join(".")}: ${error.message}`);
    }
    process.exit(1);
  }

  return result.data;
}
