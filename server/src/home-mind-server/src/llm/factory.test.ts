import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Config } from "../config.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";
import type { IFactExtractor } from "./interface.js";
import type { HomeAssistantClient } from "../ha/client.js";
import type { DeviceScanner } from "../ha/device-scanner.js";
import type { TopologyScanner } from "../ha/topology-scanner.js";

const LLMClientSpy = vi.fn();
const OpenAIChatEngineSpy = vi.fn();
const FactExtractorSpy = vi.fn();
const OpenAIFactExtractorSpy = vi.fn();

vi.mock("./client.js", () => ({
  LLMClient: class {
    constructor(...args: unknown[]) {
      LLMClientSpy(...args);
    }
  },
}));

vi.mock("./openai-client.js", () => ({
  OpenAIChatEngine: class {
    constructor(...args: unknown[]) {
      OpenAIChatEngineSpy(...args);
    }
  },
}));

vi.mock("../memory/extractor.js", () => ({
  FactExtractor: class {
    constructor(...args: unknown[]) {
      FactExtractorSpy(...args);
    }
  },
}));

vi.mock("../memory/openai-extractor.js", () => ({
  OpenAIFactExtractor: class {
    constructor(...args: unknown[]) {
      OpenAIFactExtractorSpy(...args);
    }
  },
}));

import { createChatEngine, createFactExtractor } from "./factory.js";
import { LLMClient } from "./client.js";
import { OpenAIChatEngine } from "./openai-client.js";
import { FactExtractor } from "../memory/extractor.js";
import { OpenAIFactExtractor } from "../memory/openai-extractor.js";

describe("createChatEngine", () => {
  const mockMemory = {} as IMemoryStore;
  const mockConversations = {} as IConversationStore;
  const mockExtractor = {} as IFactExtractor;
  const mockHa = {} as HomeAssistantClient;
  const mockScanner = {} as DeviceScanner;
  const mockTopology = {} as TopologyScanner;

  beforeEach(() => {
    LLMClientSpy.mockClear();
    OpenAIChatEngineSpy.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns LLMClient for anthropic provider", () => {
    const config = { llmProvider: "anthropic" } as Config;

    const engine = createChatEngine(config, mockMemory, mockConversations, mockExtractor, mockHa, mockScanner, mockTopology);

    expect(engine).toBeInstanceOf(LLMClient);
    expect(LLMClientSpy).toHaveBeenCalledWith(
      config,
      mockMemory,
      mockConversations,
      mockExtractor,
      mockHa,
      mockScanner,
      mockTopology
    );
  });

  it("returns OpenAIChatEngine for openai provider", () => {
    const config = { llmProvider: "openai" } as Config;

    const engine = createChatEngine(config, mockMemory, mockConversations, mockExtractor, mockHa, mockScanner, mockTopology);

    expect(engine).toBeInstanceOf(OpenAIChatEngine);
    expect(OpenAIChatEngineSpy).toHaveBeenCalledWith(
      config,
      mockMemory,
      mockConversations,
      mockExtractor,
      mockHa,
      mockScanner,
      mockTopology
    );
  });

  it("returns OpenAIChatEngine for ollama provider with default base URL", () => {
    const config = { llmProvider: "ollama", llmModel: "llama3.1" } as Config;

    const engine = createChatEngine(config, mockMemory, mockConversations, mockExtractor, mockHa, mockScanner, mockTopology);

    expect(engine).toBeInstanceOf(OpenAIChatEngine);
    expect(OpenAIChatEngineSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        openaiApiKey: "ollama",
        openaiBaseUrl: "http://localhost:11434/v1",
      }),
      mockMemory,
      mockConversations,
      mockExtractor,
      mockHa,
      mockScanner,
      mockTopology
    );
  });

  it("returns OpenAIChatEngine for ollama provider with custom base URL", () => {
    const config = {
      llmProvider: "ollama",
      llmModel: "llama3.1",
      ollamaBaseUrl: "http://192.168.1.50:11434/v1",
    } as Config;

    const engine = createChatEngine(config, mockMemory, mockConversations, mockExtractor, mockHa, mockScanner, mockTopology);

    expect(engine).toBeInstanceOf(OpenAIChatEngine);
    expect(OpenAIChatEngineSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        openaiApiKey: "ollama",
        openaiBaseUrl: "http://192.168.1.50:11434/v1",
      }),
      mockMemory,
      mockConversations,
      mockExtractor,
      mockHa,
      mockScanner,
      mockTopology
    );
  });
});

describe("createFactExtractor", () => {
  beforeEach(() => {
    FactExtractorSpy.mockClear();
    OpenAIFactExtractorSpy.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns FactExtractor for anthropic provider", () => {
    const config = {
      llmProvider: "anthropic",
      anthropicApiKey: "ant-key",
      llmModel: "claude-haiku-5-5",
    } as Config;

    const extractor = createFactExtractor(config);

    expect(extractor).toBeInstanceOf(FactExtractor);
    expect(FactExtractorSpy).toHaveBeenCalledWith(
      "ant-key",
      "claude-haiku-5-5"
    );
  });

  it("returns OpenAIFactExtractor for openai provider", () => {
    const config = {
      llmProvider: "openai",
      openaiApiKey: "oai-key",
      llmModel: "gpt-4o-mini",
      openaiBaseUrl: "https://proxy.example.com",
      openaiResponseFormat: "json_object",
      openaiMaxTokens: 512,
    } as Config;

    const extractor = createFactExtractor(config);

    expect(extractor).toBeInstanceOf(OpenAIFactExtractor);
    expect(OpenAIFactExtractorSpy).toHaveBeenCalledWith(
      "oai-key",
      "gpt-4o-mini",
      "https://proxy.example.com",
      "json_object",
      512,
      undefined
    );
  });

  it("passes undefined baseUrl/responseFormat and the default limit when not set", () => {
    const config = {
      llmProvider: "openai",
      openaiApiKey: "oai-key",
      llmModel: "gpt-4o-mini",
    } as Config;

    createFactExtractor(config);

    expect(OpenAIFactExtractorSpy).toHaveBeenCalledWith(
      "oai-key",
      "gpt-4o-mini",
      undefined,
      undefined,
      4096,
      undefined
    );
  });

  it.each([
    ["shrinks with a lower answer length", { maxOutputTokens: 2000 }, 2000],
    ["keeps room for a few facts", { maxOutputTokens: 256 }, 1000],
    ["doesn't grow with a higher answer length", { maxOutputTokens: 16000 }, 4096],
    ["follows its own setting first", { maxOutputTokens: 2000, openaiMaxTokens: 700 }, 700],
  ])("extraction limit %s", (_name, limits, expected) => {
    for (const llmProvider of ["openai", "ollama"]) {
      createFactExtractor({ llmProvider, openaiApiKey: "k", llmModel: "m", ...limits } as Config);
      expect(OpenAIFactExtractorSpy.mock.calls.at(-1)![4]).toBe(expected);
    }
  });

  it("returns OpenAIFactExtractor for ollama provider with default base URL", () => {
    const config = {
      llmProvider: "ollama",
      llmModel: "llama3.1",
    } as Config;

    const extractor = createFactExtractor(config);

    expect(extractor).toBeInstanceOf(OpenAIFactExtractor);
    expect(OpenAIFactExtractorSpy).toHaveBeenCalledWith(
      "ollama",
      "llama3.1",
      "http://localhost:11434/v1",
      undefined,
      4096,
      undefined
    );
  });

  it("returns OpenAIFactExtractor for ollama provider with custom base URL", () => {
    const config = {
      llmProvider: "ollama",
      llmModel: "llama3.1",
      ollamaBaseUrl: "http://192.168.1.50:11434/v1",
    } as Config;

    const extractor = createFactExtractor(config);

    expect(extractor).toBeInstanceOf(OpenAIFactExtractor);
    expect(OpenAIFactExtractorSpy).toHaveBeenCalledWith(
      "ollama",
      "llama3.1",
      "http://192.168.1.50:11434/v1",
      undefined,
      undefined,
      undefined
    );
  });

  it("hands the configured reasoning effort to every OpenAI-compatible extractor", () => {
    for (const llmProvider of ["openai", "ollama"] as const) {
      createFactExtractor({
        llmProvider,
        llmModel: "m",
        openaiApiKey: "k",
        reasoningEffort: "low",
      } as Config);
    }

    expect(OpenAIFactExtractorSpy.mock.calls.map((c) => c[5])).toEqual(["low", "low"]);
  });
});
