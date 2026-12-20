import { APIError } from "openai/error";
import { captureConsole } from "../test-console.js";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockCreate = vi.fn();

vi.mock("openai", () => {
  return {
    default: class MockOpenAI {
      chat = {
        completions: {
          create: mockCreate,
        },
      };
    },
  };
});

import { OpenAIFactExtractor } from "./openai-extractor.js";
import { resetReasoningEffortCache } from "../llm/reasoning-effort.js";
import type { Fact } from "./types.js";

describe("OpenAIFactExtractor", () => {
  let extractor: OpenAIFactExtractor;

  beforeEach(() => {
    extractor = new OpenAIFactExtractor("test-key", "gpt-4o-mini");
    mockCreate.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("logs why the provider refused, without what it sent back", async () => {
    const logged = captureConsole();
    mockCreate.mockRejectedValue(
      APIError.generate(400, { error: { message: "Not allowed", flagged_input: "Fido" } }, undefined, new Headers({ "set-cookie": "cookie" }))
    );
    expect(await extractor.extract("My dog is Fido", "Noted.")).toEqual([]);
    expect(logged()).toContain("HTTP 400");
    expect(logged()).toContain("Not allowed");
    expect(logged()).not.toMatch(/Fido|cookie/);
    vi.restoreAllMocks();
  });

  it("parses valid JSON response into ExtractedFact[]", async () => {
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify([
              {
                content: "User prefers 22°C",
                category: "preference",
                replaces: [],
              },
            ]),
          },
        },
      ],
    });

    const result = await extractor.extract("I prefer 22", "Got it!", []);

    expect(result).toEqual([
      { content: "User prefers 22°C", category: "preference", replaces: [] },
    ]);
  });

  it("filters out facts with invalid categories", async () => {
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify([
              { content: "Valid", category: "preference", replaces: [] },
              { content: "Invalid", category: "unknown_cat", replaces: [] },
            ]),
          },
        },
      ],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toHaveLength(1);
    expect(result[0].category).toBe("preference");
  });

  it("accepts all 6 valid categories", async () => {
    const categories = [
      "baseline",
      "preference",
      "identity",
      "device",
      "pattern",
      "correction",
    ];
    const facts = categories.map((c) => ({
      content: `Fact for ${c}`,
      category: c,
      replaces: [],
    }));

    mockCreate.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify(facts) } }],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toHaveLength(6);
  });

  it("handles replaces field correctly", async () => {
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify([
              {
                content: "New pref",
                category: "preference",
                replaces: ["old-1", { id: "x" }, true, "old-2"],
              },
            ]),
          },
        },
      ],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result[0].replaces).toEqual(["old-1", "old-2"]);
  });

  it("defaults replaces to empty array when not an array", async () => {
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify([
              {
                content: "A fact",
                category: "preference",
                replaces: "not-an-array",
              },
            ]),
          },
        },
      ],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result[0].replaces).toEqual([]);
  });

  it("passes existing facts to the prompt", async () => {
    const existingFacts: Fact[] = [
      {
        id: "fact-1",
        userId: "user-1",
        content: "Old preference",
        category: "preference",
        confidence: 0.8,
        createdAt: new Date(),
        confirmedAt: new Date(),
      },
    ];

    mockCreate.mockResolvedValue({
      choices: [{ message: { content: "[]" } }],
    });

    await extractor.extract("msg", "resp", existingFacts);

    const callArgs = mockCreate.mock.calls[0][0];
    const promptContent = callArgs.messages[0].content;
    expect(promptContent).toContain("fact-1");
    expect(promptContent).toContain("Old preference");
  });

  it("returns empty array when API throws", async () => {
    mockCreate.mockRejectedValue(new Error("API error"));

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([]);
  });

  it("strips markdown code fences from JSON response", async () => {
    const json = JSON.stringify([
      { content: "Daughter name is TOTO", category: "identity", replaces: [] },
    ]);
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: "```json\n" + json + "\n```" } }],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([
      { content: "Daughter name is TOTO", category: "identity", replaces: [] },
    ]);
  });

  it("strips <think>...</think> reasoning blocks before parsing", async () => {
    const json = JSON.stringify([
      { content: "User has a dog named Rex", category: "identity", replaces: [] },
    ]);
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content:
              "<think>\nThe user mentioned a pet. I should extract that.\n</think>\n" +
              json,
          },
        },
      ],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([
      { content: "User has a dog named Rex", category: "identity", replaces: [] },
    ]);
  });

  it("strips both <think> blocks and markdown fences in the same response", async () => {
    const json = JSON.stringify([
      { content: "Prefers tea", category: "preference", replaces: [] },
    ]);
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content:
              "<think>reasoning here</think>\n```json\n" + json + "\n```",
          },
        },
      ],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([
      { content: "Prefers tea", category: "preference", replaces: [] },
    ]);
  });

  it("returns empty array when content is only whitespace", async () => {
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: "   \n  " } }],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([]);
  });

  it("returns empty array when content is only a <think> block (token cap)", async () => {
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: "<think>Reasoning got truncated before emitting JSON</think>",
          },
        },
      ],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([]);
  });

  it("returns empty array when response is invalid JSON", async () => {
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: "not json at all" } }],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([]);
  });

  it("returns empty array when response is not an array", async () => {
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: '{"not": "array"}' } }],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([]);
  });

  it("returns empty array when content is null", async () => {
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: null } }],
    });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([]);
  });

  it("returns empty array when choices is empty", async () => {
    mockCreate.mockResolvedValue({ choices: [] });

    const result = await extractor.extract("msg", "resp", []);

    expect(result).toEqual([]);
  });

  it("passes baseUrl to OpenAI constructor", () => {
    // Just verifying construction doesn't throw
    const ext = new OpenAIFactExtractor(
      "key",
      "model",
      "https://proxy.example.com"
    );
    expect(ext).toBeDefined();
  });

  describe("response_format and max_tokens wiring (added v2.0.3 / v0.15.4)", () => {
    it("omits response_format when not configured (default behavior)", async () => {
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "[]" } }],
      });
      const ext = new OpenAIFactExtractor("key", "model");

      await ext.extract("u", "a", []);

      expect(mockCreate.mock.calls[0][0]).not.toHaveProperty("response_format");
    });

    it("sends response_format: { type: 'json_object' } when configured", async () => {
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "[]" } }],
      });
      const ext = new OpenAIFactExtractor(
        "key",
        "model",
        undefined,
        "json_object"
      );

      await ext.extract("u", "a", []);

      expect(mockCreate.mock.calls[0][0].response_format).toEqual({
        type: "json_object",
      });
    });

    it("leaves room for thinking when no limit is configured", async () => {
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "[]" } }],
      });
      const ext = new OpenAIFactExtractor("key", "model");

      await ext.extract("u", "a", []);

      expect(mockCreate.mock.calls[0][0].max_tokens).toBe(4096);
    });

    it("uses the configured max_tokens override", async () => {
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: "[]" } }],
      });
      const ext = new OpenAIFactExtractor(
        "key",
        "model",
        undefined,
        undefined,
        4096
      );

      await ext.extract("u", "a", []);

      expect(mockCreate.mock.calls[0][0].max_tokens).toBe(4096);
    });
  });

  describe("reasoning_effort wiring", () => {
    beforeEach(() => resetReasoningEffortCache());

    it("sends no reasoning_effort when not configured", async () => {
      mockCreate.mockResolvedValue({ choices: [{ message: { content: "[]" } }] });
      const ext = new OpenAIFactExtractor("key", "model");

      await ext.extract("u", "a", []);

      expect(mockCreate.mock.calls[0][0]).not.toHaveProperty("reasoning_effort");
    });

    it("sends the configured reasoning_effort", async () => {
      mockCreate.mockResolvedValue({ choices: [{ message: { content: "[]" } }] });
      const ext = new OpenAIFactExtractor("key", "model", undefined, undefined, undefined, "low");

      await ext.extract("u", "a", []);

      expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("low");
    });

    it("still extracts when the model rejects reasoning_effort, and stops sending it", async () => {
      vi.spyOn(console, "info").mockImplementation(() => {});
      const rejection = Object.assign(
        new Error("400 Unrecognized request argument supplied: reasoning_effort"),
        { status: 400 }
      );
      const facts = JSON.stringify([{ content: "User prefers 22°C", category: "preference" }]);
      mockCreate
        .mockRejectedValueOnce(rejection)
        .mockResolvedValue({ choices: [{ message: { content: facts } }] });
      const ext = new OpenAIFactExtractor("key", "plain-model", undefined, undefined, undefined, "low");

      const result = await ext.extract("I like 22", "Noted", []);
      await ext.extract("again", "ok", []);

      expect(result).toEqual([
        { content: "User prefers 22°C", category: "preference", replaces: [] },
      ]);
      expect(mockCreate).toHaveBeenCalledTimes(3);
      expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("low");
      expect(mockCreate.mock.calls[1][0]).not.toHaveProperty("reasoning_effort");
      expect(mockCreate.mock.calls[2][0]).not.toHaveProperty("reasoning_effort");
    });
  });
});
