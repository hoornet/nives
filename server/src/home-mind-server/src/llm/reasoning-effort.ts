/**
 * `reasoning_effort`, sent only to models that accept it.
 *
 * One add-on setting has to serve whatever model the user points it at, and
 * models without a reasoning mode (and many local servers) answer the
 * parameter with a 400 or a 422. Like the output-token cap in token-cap.ts, we
 * do not keep a list of model names: the endpoint tells us on first use, and
 * the answer is remembered for the rest of the process. The probe is refused
 * on the initial request, so nothing is billed and, for a streamed call,
 * nothing has reached the caller yet.
 */

export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high";

export type ReasoningParam = { reasoning_effort?: ReasoningEffort };

/**
 * What a `${endpoint} ${model}` pair gets instead of the configured value.
 * Nothing: it refused `reasoning_effort` itself, or it is withheld from it (see
 * `isWithheldFromMistral`). `none`: it takes tools only that way (`wantsNone`).
 */
const learned = new Map<string, ReasoningParam>();

/**
 * Some of OpenAI's newer models (gpt-5.6-luna, gpt-6-luna) refuse tools on Chat
 * Completions while they think, also when the request doesn't mention thinking
 * at all: "Function tools with reasoning_effort are not supported for
 * gpt-6-luna in /v1/chat/completions. To use function tools, use /v1/responses
 * or set reasoning_effort to 'none'." A chat always carries tools, so `none` it
 * is.
 */
export function wantsNone(error: unknown): boolean {
  const err = error as { status?: number; message?: string } | null | undefined;
  return (
    err?.status === 400 &&
    typeof err.message === "string" &&
    /tools with reasoning_effort are not supported|set reasoning_effort to ['"`]?none/i.test(err.message)
  );
}

/**
 * True when a 400 names `reasoning_effort`. Kept narrow on purpose: any other
 * 400 (bad model name, malformed tool schema) must surface unchanged.
 *
 * Mistral's spec validates with a 422 and accepts only `high` and `none`, so
 * `minimal`, `low` and `medium` would come back as a 422 whose body names the
 * field (`"loc":["body","reasoning_effort"]`). That counts as the same answer.
 * Seen live (2026-10-13): the Ministral models refuse every value, `none`
 * included, with a 400 "reasoning_effort is not enabled for this model",
 * which the 400 branch below already remembers.
 */
export function isReasoningEffortUnsupported(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const err = error as { status?: number; param?: string; message?: string };
  if (err.status !== 400 && err.status !== 422) return false;
  if (err.param === "reasoning_effort") return true;
  return typeof err.message === "string" && /reasoning[_. ]?effort/i.test(err.message);
}

/**
 * Mistral answers `high` by putting its reasoning into the reply itself: the
 * content arrives as a list of thinking and text chunks where every other
 * endpoint sends a string. Neither the chat engine nor the fact extractor
 * reads that shape yet, so the reply came out as "[object Object]" and no
 * facts were extracted. `high` and `none` are the only values Mistral
 * documents, and `none` answers in plain text, so it is the one value sent
 * there. Same host test as `isMistral()` in openai-client.ts.
 */
function isWithheldFromMistral(endpoint: string, effort: ReasoningEffort): boolean {
  return effort !== "none" && /api\.mistral\.ai/i.test(endpoint);
}

/** What to send after this refusal, or undefined when it is about something else. */
function insteadOf(sent: ReasoningParam, error: unknown): ReasoningParam | undefined {
  if (sent.reasoning_effort !== "none" && wantsNone(error)) return { reasoning_effort: "none" };
  if (isReasoningEffortUnsupported(error)) return {};
  return undefined;
}

/**
 * Run `send` with the configured `reasoning_effort`, or with what this model on
 * this endpoint is known to take instead. The same model name can be served by
 * two endpoints with different support, so the endpoint is part of the key.
 *
 * One refusal can follow another: gpt-6-luna has no `minimal`, and with no
 * value at all it refuses the tools. Each way is tried once, so a model that
 * takes none of them costs three requests at most.
 */
export async function withReasoningEffort<T>(
  model: string,
  effort: ReasoningEffort | undefined,
  send: (param: ReasoningParam) => Promise<T>,
  endpoint = ""
): Promise<T> {
  const key = `${endpoint} ${model}`;

  if (effort && !learned.has(key) && isWithheldFromMistral(endpoint, effort)) {
    learned.set(key, {});
    console.info(
      `[llm] Thinking Effort "${effort}" is not sent to Mistral, where only "none" is supported for now.`
    );
  }

  let param = learned.get(key) ?? (effort ? { reasoning_effort: effort } : {});
  const tried = new Set<ReasoningEffort | undefined>();
  for (;;) {
    try {
      return await send(param);
    } catch (error) {
      tried.add(param.reasoning_effort);
      const next = insteadOf(param, error);
      if (!next || tried.has(next.reasoning_effort)) throw error;
      learned.set(key, next);
      console.info(
        next.reasoning_effort
          ? `[llm] ${model} can use Nives's tools only with Thinking Effort "none"; sending that from now on.`
          : `[llm] ${model} rejects reasoning_effort "${param.reasoning_effort}"; sending requests without it from now on.`
      );
      param = next;
    }
  }
}

/** Test seam — what was learned is process-global by design. */
export function resetReasoningEffortCache(): void {
  learned.clear();
}
