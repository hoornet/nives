import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  withReasoningEffort,
  isReasoningEffortUnsupported,
  resetReasoningEffortCache,
  wantsNone,
} from "./reasoning-effort.js";

const rejection = Object.assign(
  new Error("400 Unrecognized request argument supplied: reasoning_effort"),
  { status: 400 }
);

// What OpenAI answers when a newer model gets tools on Chat Completions without `none`.
const toolsNeedNone = Object.assign(
  new Error(
    "400 Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. " +
      "To use function tools, use /v1/responses or set reasoning_effort to 'none'."
  ),
  { status: 400 }
);

// A value the model doesn't know. The message need not name the parameter; `param` does.
const noMinimal = Object.assign(
  new Error("400 Unsupported value: 'minimal' is not supported with the 'gpt-6-luna' model."),
  { status: 400, param: "reasoning_effort", code: "unsupported_value" }
);

describe("withReasoningEffort", () => {
  beforeEach(() => {
    resetReasoningEffortCache();
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends nothing when no effort is configured", async () => {
    const send = vi.fn().mockResolvedValue("ok");

    await withReasoningEffort("m", undefined, send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({});
  });

  it("sends the configured effort to a model that accepts it", async () => {
    const send = vi.fn().mockResolvedValue("ok");

    expect(await withReasoningEffort("m", "low", send)).toBe("ok");

    expect(send.mock.calls).toEqual([[{ reasoning_effort: "low" }]]);
  });

  it("retries without the parameter once a model rejects it, and remembers", async () => {
    const send = vi.fn().mockRejectedValueOnce(rejection).mockResolvedValue("ok");

    expect(await withReasoningEffort("plain-model", "low", send)).toBe("ok");
    expect(send.mock.calls).toEqual([[{ reasoning_effort: "low" }], [{}]]);

    // Later calls skip the probe entirely.
    await withReasoningEffort("plain-model", "low", send);
    expect(send.mock.calls[2]).toEqual([{}]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("remembers a rejection per endpoint and model, not per model name alone", async () => {
    const strict = vi.fn().mockRejectedValueOnce(rejection).mockResolvedValue("ok");
    await withReasoningEffort("m", "low", strict, "https://a.example/v1");

    const other = vi.fn().mockResolvedValue("ok");
    await withReasoningEffort("m", "low", other, "https://b.example/v1");
    expect(other).toHaveBeenCalledWith({ reasoning_effort: "low" });

    const sibling = vi.fn().mockResolvedValue("ok");
    await withReasoningEffort("other-model", "low", sibling, "https://a.example/v1");
    expect(sibling).toHaveBeenCalledWith({ reasoning_effort: "low" });
  });

  it("retries without the parameter after a 422 that names it", async () => {
    const mistral = Object.assign(
      new Error('422 {"detail":[{"type":"enum","loc":["body","reasoning_effort"],"input":"low"}]}'),
      { status: 422 }
    );
    const send = vi.fn().mockRejectedValueOnce(mistral).mockResolvedValue("ok");

    expect(await withReasoningEffort("mistral-small-latest", "low", send)).toBe("ok");
    expect(send.mock.calls).toEqual([[{ reasoning_effort: "low" }], [{}]]);
  });

  // With "high", Mistral replies in thinking and text chunks that nothing here reads yet.
  it("sends Mistral no effort but none, and says so once", async () => {
    const info = vi.mocked(console.info);
    const mistral = "https://api.mistral.ai/v1";

    for (const effort of ["minimal", "low", "medium", "high"] as const) {
      const send = vi.fn().mockResolvedValue("ok");
      expect(await withReasoningEffort(`model-${effort}`, effort, send, mistral)).toBe("ok");
      expect(send.mock.calls).toEqual([[{}]]);
    }
    expect(info).toHaveBeenCalledTimes(4);

    const again = vi.fn().mockResolvedValue("ok");
    await withReasoningEffort("model-high", "high", again, mistral);
    expect(again.mock.calls).toEqual([[{}]]);
    expect(info).toHaveBeenCalledTimes(4);
  });

  it("still sends none to Mistral, and high everywhere else", async () => {
    const none = vi.fn().mockResolvedValue("ok");
    await withReasoningEffort("m", "none", none, "https://api.mistral.ai/v1");
    expect(none.mock.calls).toEqual([[{ reasoning_effort: "none" }]]);

    const elsewhere = vi.fn().mockResolvedValue("ok");
    await withReasoningEffort("m", "high", elsewhere, "https://openrouter.ai/api/v1");
    expect(elsewhere.mock.calls).toEqual([[{ reasoning_effort: "high" }]]);
  });

  it.each([undefined, "low", "high"] as const)(
    "sends none to a model that takes tools only that way, and remembers (configured: %s)",
    async (effort) => {
      const send = vi.fn().mockRejectedValueOnce(toolsNeedNone).mockResolvedValue("ok");
      const first = effort ? { reasoning_effort: effort } : {};

      expect(await withReasoningEffort("gpt-6-luna", effort, send)).toBe("ok");
      expect(send.mock.calls).toEqual([[first], [{ reasoning_effort: "none" }]]);

      await withReasoningEffort("gpt-6-luna", effort, send);
      expect(send.mock.calls[2]).toEqual([{ reasoning_effort: "none" }]);

      // Another model starts from the configured value again.
      const other = vi.fn().mockResolvedValue("ok");
      await withReasoningEffort("gpt-5.4-mini", effort, other);
      expect(other.mock.calls).toEqual([[first]]);
    }
  );

  // OpenAI's GPT-6 models have no "minimal", and without a value they refuse the tools.
  it("ends at none when the configured value is refused first", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(noMinimal)
      .mockRejectedValueOnce(toolsNeedNone)
      .mockResolvedValue("ok");

    expect(await withReasoningEffort("gpt-6-luna", "minimal", send)).toBe("ok");
    expect(send.mock.calls).toEqual([
      [{ reasoning_effort: "minimal" }],
      [{}],
      [{ reasoning_effort: "none" }],
    ]);

    await withReasoningEffort("gpt-6-luna", "minimal", send);
    expect(send.mock.calls.slice(3)).toEqual([[{ reasoning_effort: "none" }]]);
  });

  // Fact extraction sends no tools, so it can only learn half of it.
  it("still finds none after a request without tools has dropped the value", async () => {
    const extraction = vi.fn().mockRejectedValueOnce(noMinimal).mockResolvedValue("ok");
    await withReasoningEffort("gpt-6-luna", "minimal", extraction);

    const chat = vi.fn().mockRejectedValueOnce(toolsNeedNone).mockResolvedValue("ok");
    expect(await withReasoningEffort("gpt-6-luna", "minimal", chat)).toBe("ok");
    expect(chat.mock.calls).toEqual([[{}], [{ reasoning_effort: "none" }]]);
  });

  it.each([
    [undefined, [{}, { reasoning_effort: "none" }]],
    ["low", [{ reasoning_effort: "low" }, { reasoning_effort: "none" }, {}]],
    ["none", [{ reasoning_effort: "none" }, {}]],
  ] as const)(
    "tries each way once and gives up when a model takes none of them (configured: %s)",
    async (effort, sent) => {
      const send = vi.fn().mockRejectedValue(toolsNeedNone);

      await expect(withReasoningEffort("m", effort, send)).rejects.toBe(toolsNeedNone);
      expect(send.mock.calls).toEqual(sent.map((param) => [param]));
    }
  );

  it("passes any error on when no effort is configured", async () => {
    const send = vi.fn().mockRejectedValue(rejection);

    await expect(withReasoningEffort("m", undefined, send)).rejects.toBe(rejection);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not swallow an unrelated 400", async () => {
    const unrelated = Object.assign(new Error("400 Invalid schema for function"), { status: 400 });
    const send = vi.fn().mockRejectedValue(unrelated);

    await expect(withReasoningEffort("m", "low", send)).rejects.toBe(unrelated);
    expect(send).toHaveBeenCalledTimes(1);

    // And nothing was learned from it.
    const next = vi.fn().mockResolvedValue("ok");
    await withReasoningEffort("m", "low", next);
    expect(next).toHaveBeenCalledWith({ reasoning_effort: "low" });
  });

  it("does not swallow other failures that mention the parameter", async () => {
    const serverError = Object.assign(new Error("reasoning_effort upstream timeout"), { status: 500 });
    const send = vi.fn().mockRejectedValue(serverError);

    await expect(withReasoningEffort("m", "low", send)).rejects.toBe(serverError);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("wantsNone", () => {
  it("recognises OpenAI's answer, in the older wording too", () => {
    expect(wantsNone(toolsNeedNone)).toBe(true);
    expect(
      wantsNone({
        status: 400,
        message:
          "400 Function tools with reasoning_effort are not supported for gpt-5.4 in /v1/chat/completions. " +
          "Please use /v1/responses instead.",
      })
    ).toBe(true);
  });

  it("ignores everything else", () => {
    expect(wantsNone(rejection)).toBe(false);
    expect(wantsNone({ status: 500, message: toolsNeedNone.message })).toBe(false);
    expect(wantsNone({ status: 400 })).toBe(false);
    expect(wantsNone(null)).toBe(false);
    expect(wantsNone("set reasoning_effort to 'none'")).toBe(false);
  });
});

describe("isReasoningEffortUnsupported", () => {
  it("recognises the structured param field", () => {
    expect(
      isReasoningEffortUnsupported({ status: 400, param: "reasoning_effort", message: "nope" })
    ).toBe(true);
  });

  it("recognises the parameter named in the message only", () => {
    expect(isReasoningEffortUnsupported(rejection)).toBe(true);
    expect(
      isReasoningEffortUnsupported({ status: 400, message: "Unknown field: reasoning.effort" })
    ).toBe(true);
  });

  // Mistral validates with 422. The SDK folds the response body into the
  // message, so the field shows up as it does in `detail[].loc`.
  it("recognises a 422 that names the parameter", () => {
    const mistral = {
      status: 422,
      message:
        '422 {"detail":[{"type":"enum","loc":["body","reasoning_effort"],' +
        '"msg":"Input should be \'high\' or \'none\'","input":"low"}]}',
    };
    expect(isReasoningEffortUnsupported(mistral)).toBe(true);
    expect(isReasoningEffortUnsupported({ status: 422, param: "reasoning_effort" })).toBe(true);
  });

  it("leaves a 422 about anything else alone", () => {
    const unrelated = {
      status: 422,
      message:
        '422 {"detail":[{"type":"extra_forbidden","loc":["body","stream_options"],' +
        '"msg":"Extra inputs are not permitted"}]}',
    };
    expect(isReasoningEffortUnsupported(unrelated)).toBe(false);
  });

  it("ignores everything else", () => {
    expect(isReasoningEffortUnsupported({ status: 400, message: "model not found" })).toBe(false);
    expect(isReasoningEffortUnsupported({ status: 401, param: "reasoning_effort" })).toBe(false);
    expect(isReasoningEffortUnsupported(null)).toBe(false);
    expect(isReasoningEffortUnsupported("reasoning_effort")).toBe(false);
  });
});
