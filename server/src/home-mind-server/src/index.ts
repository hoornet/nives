import "dotenv/config";
import express from "express";
import cors from "cors";
import { createRequire } from "module";
import path from "node:path";
import { loadConfig } from "./config.js";
import { createAuthMiddleware } from "./api/auth.js";
import { mountJsonBody } from "./api/json-body.js";

// Read version from package.json
const require = createRequire(import.meta.url);
const { version } = require("../package.json");
import { SqliteMemoryStore } from "./memory/sqlite-store.js";
import { IMPORT_FAILED_NOTIFICATION_ID, moveShodhMemories, removeOldShodhData } from "./memory/shodh-import.js";
import { createConversationStore } from "./memory/conversation-factory.js";
import { MERGE_MARKER_FILENAME } from "./memory/shared-memory.js";
import { HomeAssistantClient } from "./ha/client.js";
import { DeviceScanner } from "./ha/device-scanner.js";
import { DEFAULT_LAYOUT_DOMAINS, TopologyScanner } from "./ha/topology-scanner.js";
import { fetchExposedEntities } from "./ha/exposed-entities.js";
import { AssistExposure } from "./ha/exposure.js";
import { createChatEngine, createFactExtractor } from "./llm/factory.js";
import { createRouter } from "./api/routes.js";
import { createPageApp } from "./page/app.js";
import { supervisorCheck, supervisorVersion } from "./page/identity.js";
import { createSttService } from "./stt/stt-service.js";
import { createTtsService } from "./tts/tts-service.js";
import { MemoryCleanupJob } from "./jobs/memory-cleanup.js";
import { scheduleClearStartupNotices } from "./jobs/startup-notices.js";
import { scheduleNothingExposedNotice } from "./jobs/nothing-exposed-notice.js";

// Load configuration
const config = loadConfig();

// Initialize components
console.log("Initializing Home Mind API...");

const memory = new SqliteMemoryStore(config.memoryDbPath);
console.log(`  ✓ Memory store: ${config.memoryDbPath}`);

// Initialize conversation store
const conversations = createConversationStore(config);
console.log(`  ✓ Conversation store: ${config.conversationStorage}`);

const extractor = createFactExtractor(config);
console.log(`  Fact extractor: ${config.llmProvider}/${config.llmModel}`);

// One reading of "what may the assistant see", shared by the room map and the
// tools. Home Assistant filters both from the same list; when only the layout
// followed it, search_entities still returned every entity in the house.
const exposure = new AssistExposure(() =>
  fetchExposedEntities(config.haUrl, config.haToken, { skipTlsVerify: config.haSkipTlsVerify })
);

const ha = new HomeAssistantClient(config, config.toolsFromExposed ? exposure : undefined);
console.log(`  Home Assistant: ${config.haUrl}`);

// Before anything can be asked: an empty memory that learns would be wrong
// once the earlier memories arrive.
const memoryMove = await moveShodhMemories(memory, ha, config);

console.log(
  `  Tools: ${
    config.toolsFromExposed
      ? "limited to the entities exposed to Assist"
      : "the whole house (TOOLS_FROM_EXPOSED=false)"
  }`
);

let deviceOverrides = {};
if (config.deviceOverrides) {
  try {
    deviceOverrides = JSON.parse(config.deviceOverrides);
  } catch {
    console.warn("  ⚠ DEVICE_OVERRIDES is not valid JSON — ignored");
  }
}
const scanner = new DeviceScanner(ha, 30 * 60 * 1000, deviceOverrides);
// The layout is sent with every request, so on a large install its size is a
// standing cost. "all" opts out of filtering; otherwise a comma-separated list
// overrides the default domain set.
const layoutDomains =
  config.layoutDomains?.trim().toLowerCase() === "all"
    ? null
    : config.layoutDomains
      ? config.layoutDomains.split(",").map((d) => d.trim()).filter(Boolean)
      : DEFAULT_LAYOUT_DOMAINS;
// The entities the user exposed to Assist are Home Assistant's own answer to
// "what should the assistant see", so prefer them over the domain heuristic.
// Reading them needs the websocket API; when that fails the domains apply.
const exposureProvider = config.layoutFromExposed ? () => exposure.list() : null;
const topology = new TopologyScanner(ha, 30 * 60 * 1000, layoutDomains, exposureProvider);
await Promise.all([scanner.scan(), topology.scan()]);
console.log(`  ✓ Device scanner: ${scanner.getProfiles().length} light profiles loaded`);
console.log(`  ✓ Topology scanner: home layout ${topology.hasLayout() ? "loaded" : "unavailable"}`);

const llm = createChatEngine(config, memory, conversations, extractor, ha, scanner, topology);
console.log(`  LLM client: ${config.llmProvider}/${config.llmModel}`);

// Initialize STT (optional — only when STT_PROVIDER is set)
const stt = createSttService(config);
if (stt) {
  console.log(`  STT: ${config.sttProvider} / ${config.sttModel}`);
} else {
  console.log("  STT: disabled");
}

// Initialize TTS (optional — only when TTS_PROVIDER is set)
const tts = createTtsService(config);
if (tts) {
  console.log(
    `  TTS: ${config.ttsProvider} / ${config.ttsModel} (voice: ${config.ttsVoice}` +
      `${config.ttsLanguage ? `, language: ${config.ttsLanguage}` : ""})`
  );
} else {
  console.log("  TTS: disabled");
}

// Create Express app
const app = express();

// CORS middleware (only when CORS_ORIGINS is configured)
if (config.corsOrigins) {
  const origins = config.corsOrigins.split(",").map((o) => o.trim());
  app.use(cors({ origin: origins, credentials: true }));
  console.log(`  CORS: ${origins.join(", ")}`);
}

// Size limit and the refusal of compressed bodies: see api/json-body.ts.
mountJsonBody(app);

// API token auth (only when API_TOKEN is configured)
const authMiddleware = createAuthMiddleware(config.apiToken);
app.use("/api", authMiddleware);

// Add request logging
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    console.log(`${req.method} ${req.path} ${res.statusCode} ${duration}ms`);
  });
  next();
});

// The one-time memory merge records itself next to the conversation database.
// With in-memory conversations there is nowhere durable to put it, and the
// merge's own duplicate check keeps a repeat from copying anything.
const mergeMarkerPath =
  config.conversationStorage === "sqlite"
    ? path.join(path.dirname(config.conversationDbPath), MERGE_MARKER_FILENAME)
    : undefined;

// Mount API routes
app.use("/api", createRouter(llm, memory, version, config.customPrompt, conversations, stt ?? undefined, tts ?? undefined, config.ttsLanguage, mergeMarkerPath));

// Root endpoint
app.get("/", (_req, res) => {
  res.json({
    name: "Home Mind Server",
    version,
    description: "Home Assistant AI with long-term memory for voice integration",
    memoryBackend: "sqlite",
    conversationStorage: config.conversationStorage,
    endpoints: {
      chat: "POST /api/chat",
      chatStream: "POST /api/chat/stream",
      memory: "GET /api/memory/:userId",
      health: "GET /api/health",
    },
  });
});

// Start server
app.listen(config.port, (error?: Error) => {
  // Express 5 hands a listen error (a port already in use) to this callback
  // instead of throwing. Ignoring it printed "Ready" for a server that could
  // never answer, while another process held the port.
  if (error) {
    console.error(`Could not listen on port ${config.port}: ${error.message}`);
    process.exit(1);
  }
  console.log(`
┌─────────────────────────────────────────┐
│      Home Mind Server Started           │
├─────────────────────────────────────────┤
│  Port: ${config.port.toString().padEnd(33)}│
│  LLM: ${(config.llmProvider + "/" + config.llmModel).substring(0, 32).padEnd(32)}│
│  Memory: ${config.memoryDbPath.substring(0, 30).padEnd(30)}│
│  Conversations: ${config.conversationStorage.padEnd(23)}│
│  HA URL: ${config.haUrl.substring(0, 30).padEnd(30)}│
│  Log Level: ${config.logLevel.padEnd(27)}│
└─────────────────────────────────────────┘

Ready to accept requests at http://localhost:${config.port}
`);
});

// The memory page, behind Home Assistant's ingress. A failure here leaves chat running.
if (config.pagePort !== undefined) {
  try {
    const page = createPageApp({
      memory,
      trusted: supervisorCheck(() => supervisorVersion(config.haToken)),
      startFresh: () => memoryMove.startFresh(),
    });
    page.listen(config.pagePort, (error?: Error) => {
      if (error) console.error(`[page] Could not listen on port ${config.pagePort}: ${error.message}`);
      else console.log(`  Memory page: port ${config.pagePort}`);
    });
  } catch (err) {
    console.error(`[page] The memory page could not start: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// Start periodic memory cleanup
const cleanupJob = new MemoryCleanupJob(memory, conversations, config.memoryCleanupIntervalHours, async () => {
  if (config.shodhStorage) await removeOldShodhData(memory, config.shodhStorage);
});
cleanupJob.start();

// Clear the no-key notice, now that the server runs, and notices left by
// earlier versions.
// The one about moving memories may be left from a run that ended before it
// could clear it.
const cancelClearNotices = scheduleClearStartupNotices(ha, {
  more: () => (memory.importPending ? [] : [IMPORT_FAILED_NOTIFICATION_ID]),
});

// With the tools bounded, a home that exposes nothing gives the assistant
// nothing to reach; tell the user why rather than leave Nives looking broken.
const cancelExposureNotice = config.toolsFromExposed
  ? scheduleNothingExposedNotice(ha, exposure)
  : () => {};

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("Shutting down...");
  cleanupJob.stop();
  memoryMove.stop();
  cancelClearNotices();
  cancelExposureNotice();
  conversations.close();
  memory.close();
  process.exit(0);
});

process.on("SIGINT", () => {
  console.log("Shutting down...");
  cleanupJob.stop();
  memoryMove.stop();
  cancelClearNotices();
  cancelExposureNotice();
  conversations.close();
  memory.close();
  process.exit(0);
});
