import type { Config } from "../config.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";
import { HomeAssistantClient } from "../ha/client.js";
import { DeviceScanner } from "../ha/device-scanner.js";
import { TopologyScanner } from "../ha/topology-scanner.js";
import type { IChatEngine, IFactExtractor } from "./interface.js";
import { LLMClient } from "./client.js";
import { OpenAIChatEngine } from "./openai-client.js";
import { FactExtractor } from "../memory/extractor.js";
import { OpenAIFactExtractor } from "../memory/openai-extractor.js";
import { EXTRACTION_OUTPUT_CAP } from "../memory/extraction-prompt.js";

export function createChatEngine(
  config: Config,
  memory: IMemoryStore,
  conversations: IConversationStore,
  extractor: IFactExtractor,
  ha: HomeAssistantClient,
  scanner: DeviceScanner,
  topology: TopologyScanner
): IChatEngine {
  switch (config.llmProvider) {
    case "openai":
      return new OpenAIChatEngine(config, memory, conversations, extractor, ha, scanner, topology);
    case "ollama":
      return new OpenAIChatEngine(
        {
          ...config,
          openaiApiKey: "ollama",
          openaiBaseUrl: config.ollamaBaseUrl ?? "http://localhost:11434/v1",
        },
        memory,
        conversations,
        extractor,
        ha,
        scanner,
        topology
      );
    case "anthropic":
      return new LLMClient(config, memory, conversations, extractor, ha, scanner, topology);
  }
}

/**
 * Someone who lowers the answer length because their local server refuses long
 * requests needs the extraction request to shrink too, and the add-on has no
 * separate setting for it. Never below 1000, which a few facts need.
 */
function extractionCap(config: Config): number {
  return (
    config.openaiMaxTokens ??
    Math.min(EXTRACTION_OUTPUT_CAP, Math.max(1000, config.maxOutputTokens ?? EXTRACTION_OUTPUT_CAP))
  );
}

export function createFactExtractor(config: Config): IFactExtractor {
  switch (config.llmProvider) {
    case "openai":
      return new OpenAIFactExtractor(
        config.openaiApiKey!,
        config.llmModel,
        config.openaiBaseUrl,
        config.openaiResponseFormat,
        extractionCap(config),
        config.reasoningEffort
      );
    case "ollama":
      return new OpenAIFactExtractor(
        "ollama",
        config.llmModel,
        config.ollamaBaseUrl ?? "http://localhost:11434/v1",
        config.openaiResponseFormat,
        extractionCap(config),
        config.reasoningEffort
      );
    case "anthropic":
      return new FactExtractor(config.anthropicApiKey!, config.llmModel);
  }
}
