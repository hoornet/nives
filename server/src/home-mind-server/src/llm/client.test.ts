import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Config } from "../config.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { IConversationStore } from "../memory/types.js";
import type { IFactExtractor } from "./interface.js";
import type { HomeAssistantClient } from "../ha/client.js";
import type { DeviceScanner } from "../ha/device-scanner.js";
import type { TopologyScanner } from "../ha/topology-scanner.js";

/**
 * The Anthropic SDK's `messages.stream()` returns an object we subscribe to and
 * then await. Mock the two members the engine touches.
 */
const mockStream = vi.fn();

vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {
    messages = { stream: mockStream };
  },
}));

vi.mock("./tool-handler.js", () => ({
  handleToolCall: vi.fn().mockResolvedValue({ state: "on" }),
  extractAndStoreFacts: vi.fn().mockResolvedValue(1),
}));

import { handleToolCall } from "./tool-handler.js";
import { isConfirmed, recordPreview } from "./automation-confirmations.js";
import { LLMClient } from "./client.js";

function finalMessage(overrides: Record<string, unknown>) {
  const message = {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-test",
    content: [],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1200, output_tokens: 40 },
    ...overrides,
  };
  return {
    on: vi.fn(),
    finalMessage: vi.fn().mockResolvedValue(message),
  };
}

describe("LLMClient (Anthropic engine)", () => {
  let engine: LLMClient;
  let config: Config;
  let history: ReturnType<typeof vi.fn>;
  let memory: IMemoryStore;

  beforeEach(() => {
    mockStream.mockReset();
    config = {
      llmProvider: "anthropic",
      llmModel: "claude-test",
      anthropicApiKey: "test-key",
      memoryTokenLimit: 1500,
      logLevel: "info",
    } as Config;

    history = vi.fn().mockReturnValue([]);
    memory = {
      getFactsWithinTokenLimit: vi.fn().mockResolvedValue([]),
      mark: () => 0,
      goneSince: () => [],
    } as unknown as IMemoryStore;
    const conversations = {
      getConversationHistory: history,
      storeMessage: vi.fn(),
    } as unknown as IConversationStore;
    const scanner = {
      refreshIfStale: vi.fn().mockResolvedValue(undefined),
      hasProfiles: vi.fn().mockReturnValue(false),
      formatCheatSheet: vi.fn().mockReturnValue(""),
    } as unknown as DeviceScanner;
    const topology = {
      refreshIfStale: vi.fn().mockResolvedValue(undefined),
      hasLayout: vi.fn().mockReturnValue(false),
      formatSection: vi.fn().mockReturnValue(""),
    } as unknown as TopologyScanner;

    engine = new LLMClient(
      config,
      memory,
      conversations,
      {} as IFactExtractor,
      {} as HomeAssistantClient,
      scanner,
      topology
    );
  });

  it("asks the memory for the facts that match the message", async () => {
    mockStream.mockReturnValue(
      finalMessage({ content: [{ type: "text", text: "Hello" }] })
    );
    await engine.chat({ message: "Hi", userId: "u" });
    expect(vi.mocked(memory.getFactsWithinTokenLimit).mock.calls).toEqual([["u", 1500, "Hi"]]);
  });

  it("counts a preview only when it was put into words", async () => {
    history.mockReturnValue([{ role: "assistant", content: "Shall I?" }]);
    for (const [text, confirmed] of [["", false], ["  ", false], ["\u200b", false], ["Really?", true]] as const) {
      vi.mocked(handleToolCall).mockImplementationOnce(async (_ha, _tool, _input, ctx) => {
        recordPreview("conv-q", "delete_automation", { entity_id: "automation.x" }, { turnId: ctx?.turnId ?? "" });
        return { confirmation_required: true };
      });
      mockStream.mockReturnValueOnce(
        finalMessage({ content: [{ type: "tool_use", id: "t1", name: "x", input: {} }], stop_reason: "tool_use" })
      );
      mockStream.mockReturnValueOnce(finalMessage({ content: text ? [{ type: "text", text }] : [] }));
      const { response, error } = await engine.chat({ message: "Hi", userId: "u", conversationId: "conv-q" });
      expect(error ? "" : response).toBe(confirmed ? text : "");
      expect(error === undefined).toBe(confirmed);
      expect(vi.mocked(handleToolCall).mock.lastCall?.[3]).toMatchObject({ message: "Hi", previous: "question", arrived: expect.any(Number) });
      expect(isConfirmed("conv-q", "delete_automation", { entity_id: "automation.x" }, { turnId: "next" })).toBe(confirmed);
    }
  });

  it("does not count a preview when the answer about it was cut off", async () => {
    history.mockReturnValue([]);
    vi.mocked(handleToolCall).mockImplementationOnce(async (_ha, _tool, _input, ctx) => {
      recordPreview("conv-cut", "delete_automation", { entity_id: "automation.x" }, { turnId: ctx?.turnId ?? "" });
      return { confirmation_required: true };
    });
    mockStream.mockReturnValueOnce(
      finalMessage({ content: [{ type: "tool_use", id: "t1", name: "x", input: {} }], stop_reason: "tool_use" })
    );
    mockStream.mockReturnValueOnce(finalMessage({ content: [{ type: "text", text: "Let me" }], stop_reason: "max_tokens" }));
    await engine.chat({ message: "Hi", userId: "u", conversationId: "conv-cut" });
    expect(isConfirmed("conv-cut", "delete_automation", { entity_id: "automation.x" }, { turnId: "next" })).toBe(false);
  });

  it("knows the opening message from one after a turn the model left unanswered", async () => {
    for (const [before, previous] of [[[], undefined], [[{ role: "user", content: "Forget it" }], "statement"]] as const) {
      history.mockReturnValue(before);
      mockStream.mockReturnValueOnce(
        finalMessage({ content: [{ type: "tool_use", id: "t1", name: "x", input: {} }], stop_reason: "tool_use" })
      );
      mockStream.mockReturnValueOnce(finalMessage({ content: [{ type: "text", text: "Hello" }] }));
      await engine.chat({ message: "yes", userId: "u", conversationId: "conv-q" });
      expect(vi.mocked(handleToolCall).mock.lastCall?.[3]?.previous).toBe(previous);
    }
  });

  it("uses the shared ceiling by default", async () => {
    mockStream.mockReturnValue(
      finalMessage({ content: [{ type: "text", text: "Hello" }] })
    );
    await engine.chat({ message: "Hi", userId: "u" });
    expect(mockStream.mock.calls[0][0].max_tokens).toBe(8192);
  });

  it("gives a spoken answer the same room, because thinking counts too", async () => {
    mockStream.mockReturnValue(
      finalMessage({ content: [{ type: "text", text: "Hello" }] })
    );
    await engine.chat({ message: "Hi", userId: "u", isVoice: true });
    expect(mockStream.mock.calls[0][0].max_tokens).toBe(8192);
  });

  it("honours a configured ceiling over the default", async () => {
    config.maxOutputTokens = 12000;
    mockStream.mockReturnValue(
      finalMessage({ content: [{ type: "text", text: "Hello" }] })
    );
    await engine.chat({ message: "Hi", userId: "u" });
    expect(mockStream.mock.calls[0][0].max_tokens).toBe(12000);
  });

  it("says so when a written answer was cut off part way", async () => {
    mockStream.mockReturnValue(
      finalMessage({
        content: [{ type: "text", text: "The kitchen sensor reads" }],
        stop_reason: "max_tokens",
      })
    );
    const result = await engine.chat({ message: "Hi", userId: "u" });
    expect(result.response).toContain("The kitchen sensor reads");
    expect(result.response).toContain("ran out of room");
    expect(result.error).toBeUndefined();
  });

  it("keeps the spoken notice short", async () => {
    mockStream.mockReturnValue(
      finalMessage({
        content: [{ type: "text", text: "It is 21 degrees" }],
        stop_reason: "max_tokens",
      })
    );
    const result = await engine.chat({ message: "Hi", userId: "u", isVoice: true });
    expect(result.response).toContain("ran out of room");
    expect(result.response).not.toContain("add-on settings");
  });

  it("attaches MAX_TOKENS_TRUNCATED when the cap left nothing at all", async () => {
    mockStream.mockReturnValue(
      finalMessage({ content: [], stop_reason: "max_tokens" })
    );
    const result = await engine.chat({ message: "Hi", userId: "u" });
    expect(result.response).toBe("");
    expect(result.error?.code).toBe("MAX_TOKENS_TRUNCATED");
    expect(result.error?.hint).toMatch(/ran out of room/);
  });

  it("says why when the cap cut off a tool call and nothing was written", async () => {
    mockStream.mockReturnValue(
      finalMessage({
        content: [{ type: "tool_use", id: "t1", name: "get_history", input: {} }],
        stop_reason: "max_tokens",
      })
    );
    const result = await engine.chat({ message: "Hi", userId: "u", isVoice: true });
    expect(result.error?.code).toBe("MAX_TOKENS_TRUNCATED");
  });

  it("returns the text on both sides of a thinking block", async () => {
    mockStream.mockReturnValue(
      finalMessage({
        content: [
          { type: "text", text: "The attic is at 60%. " },
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "text", text: "That is fine." },
        ],
      })
    );
    const result = await engine.chat({ message: "Hi", userId: "u" });
    expect(result.response).toBe("The attic is at 60%. That is fine.");
  });

  it("attaches EMPTY_CONTENT for an empty reply that did not hit the cap", async () => {
    mockStream.mockReturnValue(finalMessage({ content: [], stop_reason: "end_turn" }));
    const result = await engine.chat({ message: "Hi", userId: "u" });
    expect(result.error?.code).toBe("EMPTY_CONTENT");
  });

  it("leaves a complete answer untouched and error-free", async () => {
    mockStream.mockReturnValue(
      finalMessage({ content: [{ type: "text", text: "It is 21 degrees." }] })
    );
    const result = await engine.chat({ message: "Hi", userId: "u" });
    expect(result.response).toBe("It is 21 degrees.");
    expect(result.error).toBeUndefined();
  });

  it("keeps what is forgotten for the page, unless someone signed in asks", async () => {
    const kept = async (pagePort: number | undefined, signedIn?: boolean) => {
      config.pagePort = pagePort;
      vi.mocked(handleToolCall).mockClear();
      mockStream
        .mockReturnValueOnce(
          finalMessage({
            content: [{ type: "tool_use", id: "toolu_1", name: "forget_memory", input: { query: "x" } }],
            stop_reason: "tool_use",
          })
        )
        .mockReturnValueOnce(finalMessage({ content: [{ type: "text", text: "Done" }] }));
      await engine.chat({ message: "yes", userId: "u", signedIn });
      return vi.mocked(handleToolCall).mock.calls[0]![3]!.keepForgotten;
    };
    expect(await kept(8099)).toBe(true);
    expect(await kept(8099, false)).toBe(true);
    expect(await kept(8099, true)).toBe(false);
    // Without the page nobody could put it back.
    expect(await kept(undefined)).toBe(false);
  });

  describe("at the tool-call cap", () => {
    const toolTurn = () =>
      finalMessage({
        content: [{ type: "tool_use", id: "toolu_1", name: "get_state", input: { entity_id: "light.hall" } }],
        stop_reason: "tool_use",
      });

    it("reports the lookup limit when the forced last turn still only asks for a tool", async () => {
      // Same hint as the OpenAI engine: the loop has stopped, so the call is
      // not run, and an empty reply must not look like success.
      vi.spyOn(console, "warn").mockImplementation(() => {});
      mockStream.mockImplementation(() => toolTurn());

      const result = await engine.chat({ message: "Check every light", userId: "u" });

      // The first turn, eight tool rounds, the last of them forced.
      expect(mockStream).toHaveBeenCalledTimes(9);
      expect(mockStream.mock.calls[8][0].tool_choice).toEqual({ type: "none" });
      expect(mockStream.mock.calls[7][0]).not.toHaveProperty("tool_choice");
      expect(result.response).toBe("");
      expect(result.error?.code).toBe("EMPTY_CONTENT");
      expect(result.error?.hint).toMatch(/limit of lookups/);
    });

    it("returns the answer when the forced last turn writes one", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      let calls = 0;
      mockStream.mockImplementation(() =>
        ++calls < 9
          ? toolTurn()
          : finalMessage({ content: [{ type: "text", text: "All lights are off." }] })
      );

      const result = await engine.chat({ message: "Check every light", userId: "u" });

      expect(result.response).toBe("All lights are off.");
      expect(result.error).toBeUndefined();
    });

    it("does not blame the lookup limit for a tool call cut off by the output cap", async () => {
      mockStream.mockReturnValue(
        finalMessage({
          content: [{ type: "tool_use", id: "toolu_1", name: "get_state", input: {} }],
          stop_reason: "max_tokens",
        })
      );

      const result = await engine.chat({ message: "Hi", userId: "u" });

      expect(mockStream).toHaveBeenCalledTimes(1);
      expect(result.error?.hint ?? "").not.toMatch(/limit of lookups/);
    });
  });

  it("logs the cap being reached with Anthropic's usage field names", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockStream.mockReturnValue(
      finalMessage({
        content: [{ type: "text", text: "partial" }],
        stop_reason: "max_tokens",
        usage: { input_tokens: 81446, output_tokens: 8192 },
      })
    );
    await engine.chat({ message: "Hi", userId: "u" });
    const line = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes("output cap reached"));
    expect(line).toContain("cap=8192");
    expect(line).toContain("prompt=81446");
    expect(line).toContain("completion=8192");
    // Anthropic gives no reasoning count; the log must say so, not print 0.
    expect(line).toContain("reasoning=unreported");
    warn.mockRestore();
  });
});
