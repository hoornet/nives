import type { HomeAssistantClient, AutomationConfig } from "../ha/client.js";
import { summarizeHistory } from "./history-summary.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { IFactExtractor } from "./interface.js";
import type { ExtractedFact } from "../memory/types.js";
import { forAssistant } from "../ha/assistant-view.js";
import { filterFacts } from "../memory/fact-patterns.js";
import {
  type Turn,
  isConfirmed,
  noteRequest,
  recordPreview,
  describePending,
  pendingMemories,
  clearIdentity,
  rearmConfirmation,
  wasAsked,
} from "./automation-confirmations.js";
import {
  resolveForgetQuery,
  contentSimilarity,
  factKey,
  looksLikeRelearn,
  saysAgain,
  MATCH_THRESHOLD,
  MAX_CANDIDATES,
  SUGGESTION_THRESHOLD,
  type ResolutionResult,
} from "../memory/fact-resolution.js";
import type { Fact, ReplacedFact } from "../memory/types.js";
import { describeToolFailure, describeToolInput, givesSecret, namesCode } from "./log-input.js";

/**
 * Per-request context for tools that need conversation continuity (e.g. the
 * confirmation gate) or the requesting user's memory (forget_memory).
 *
 * Engines MUST create ONE ToolContext per chat() turn and pass that same
 * instance to every handleToolCall in the turn's tool loop — forget_memory
 * writes `suppressExtraction` back onto it, and a fresh literal per call would
 * silently drop the flag.
 */
export interface ToolContext extends Partial<Turn> {
  conversationId?: string;
  /** The requesting user — required for memory tools. */
  userId?: string;
  /** The memory store — required for memory tools. */
  memory?: IMemoryStore;
  /**
   * Hide a forgotten memory instead of deleting it, so that it can be put back on
   * the memory page: nobody signed in asked for it, and there is such a page.
   */
  keepForgotten?: boolean;
  /**
   * Memory contents this turn's forget_memory calls touched — previewed,
   * deleted, or offered as candidates. Post-turn extraction filters these out,
   * so the "forget that X" transcript can never re-teach X, while anything ELSE said in
   * the same breath — "…and my name is now Y" — is still learned normally.
   */
  forgetTargets?: string[];
  /** What this turn's forget_memory calls have settled, and what they answered. */
  settled?: { content: string; result: Record<string, unknown> }[];
}

/**
 * Did the memory we previewed disappear before the user confirmed?
 *
 * Live on real HA: "forget that my name is Jure — my name is now HAL 9000"
 * previews the delete, then the async extractor stores the new name and its
 * `replaces` path deletes the old fact. By the time the user says yes, the
 * previewed memory is gone, and re-resolving the same query lands on the
 * nearest survivor — the replacement — so the assistant offers to forget the
 * name the user just set. It is caught by the gate (a mismatched identity only
 * re-previews, never deletes), but proposing that at all is wrong. The user's
 * intent is already satisfied here, so say so.
 *
 * The same goes for a memory forgotten earlier and still kept on the memory
 * page, whoever asked for that and in whichever conversation. What the user is
 * told depends on what is really still there, so that is looked up, never assumed.
 *
 * Only for a memory named by its exact text. One that is merely similar is
 * suggested instead (see forgetMemory): "it is forgotten" about the wrong one
 * would leave the one the user means in use, and a yes to it would be nobody's.
 */
async function notInUseResult(
  input: Record<string, unknown>,
  ctx: ToolContext,
  memory: IMemoryStore,
  userId: string,
  query: string,
  hidden: string[],
  kept: ReplacedFact[]
): Promise<Record<string, unknown> | null> {
  if (!ctx.conversationId) return null;
  const conversationId = gateOf(ctx.conversationId, userId);
  const text = hidden.find((old) => names(query, old));
  if (text === undefined) return null;
  noteForgetTargets(ctx, text);
  if (!kept.some((r) => factKey(r.content) === factKey(text))) {
    clearIdentity(conversationId, "forget_memory", text);
    return settle(ctx, text, { success: true, already_gone: true, message: NO_LONGER_STORED });
  }
  if (keeps(ctx, text)) {
    clearIdentity(conversationId, "forget_memory", text);
    return settle(ctx, text, {
      success: true,
      already_gone: true,
      message:
        "That memory is no longer used. The user's request is ALREADY satisfied: tell them it is forgotten, and that for up to 30 days it can be put back or deleted for good on the Nives page in Home Assistant's sidebar. Do NOT report a failure, do NOT say you could not find it, and do NOT offer to forget any other memory instead.",
    });
  }
  // Only hidden. With the user's yes it goes for good.
  const turn = { ...ctx, turnId: ctx.turnId ?? "" };
  const ask = askFirst(input, query, conversationId, turn, text,
    'This memory was forgotten or replaced before and has not been used since. Earlier replies that said so were RIGHT: do NOT take them back or apologize for them. Only its text is still kept, so that it can be put back, and it is deleted by itself within 30 days. Tell the user that, quoting "memory_to_forget" word for word, and ask whether to delete it for good now; that has not happened yet. Then STOP. Once their LATEST message says yes to that, call forget_memory again with "query" set to that exact text and "confirmed" set to true.'
  );
  if (ask) return ask;
  try {
    await memory.deleteReplaced(userId, text);
  } catch (err) {
    console.error("[memory] Could not delete a replaced fact:", err);
    rearmConfirmation(conversationId, "forget_memory", {}, performance.now(), text, turn.turnId);
    return { error: COULD_NOT_DELETE };
  }
  clearIdentity(conversationId, "forget_memory", text);
  return settle(ctx, text, { success: true, already_gone: true, message: NO_LONGER_STORED });
}

/**
 * What to tell the model as long as the user hasn't agreed to forget exactly
 * this memory; null once they have.
 *
 * Coming back after the user wrote something is not enough: the model also
 * calls again to check what it said before ("Why do you still have that?"), or
 * names one that merely resembles this memory. So the call has to say that they
 * agreed, and name the memory by its exact text. One that doesn't leaves the
 * question open, and the right call can follow in the same turn.
 */
function askFirst(
  input: Record<string, unknown>,
  query: string,
  conversationId: string,
  turn: Turn,
  text: string,
  preview: string
): Record<string, unknown> | null {
  // Some models send every argument as text.
  const yes = input.confirmed === true || (typeof input.confirmed === "string" && /^true$/i.test(input.confirmed.trim()));
  const agreed = yes && factKey(query) === factKey(text);
  if (!agreed && wasAsked(conversationId, "forget_memory", turn, text)) {
    return {
      confirmation_required: true,
      memory_to_forget: text,
      message:
        'The user was already asked whether to forget this memory. If their LATEST message says yes to that, it is NOT done yet: call forget_memory once more NOW, with "query" set to the exact text in "memory_to_forget" and "confirmed" set to true. If it says anything else (no, a question, another wish), do NOT call again for this memory: it stays as it was, so answer what they said and never claim that it was forgotten. What you told them about it before was right.',
    };
  }
  if (isConfirmed(conversationId, "forget_memory", {}, turn, text)) return null;
  recordPreview(conversationId, "forget_memory", {}, turn, text);
  return { confirmation_required: true, memory_to_forget: text, message: preview };
}

const NO_LONGER_STORED =
  "That memory is no longer stored; it is gone for good. The user's request is satisfied: tell them it is forgotten. Earlier replies about it were RIGHT: do NOT take them back or apologize for them. Do NOT report a failure, do NOT say you could not find it, and do NOT offer to forget any other memory instead.";

const WITHHELD =
  "An earlier version saved codes, PINs or passwords. You can't see them and can't forget them, because anyone who can talk to you could have them read out. NOTHING was deleted. Tell the user that they can be forgotten on the Nives page in Home Assistant's sidebar, where they are listed without their text. Do NOT guess what they say, do NOT claim that the one the user means is among them, and do NOT offer to forget any other memory instead. Only if the user asked about something else than a code, PIN or password, call forget_memory again with the exact text of that memory.";

/**
 * Whether a request names a memory by its text. A code has to match to the letter, because the
 * answer quotes the stored text: someone who has it nearly right would be told the rest.
 */
const names = (query: string, content: string) =>
  givesSecret(content) ? query === content : factKey(query) === factKey(content);

/**
 * Whether a request is about a code the model can't see. Decided by the request alone, unless it
 * is the text of a memory the model does see ("The garage has a code lock"). Comparing it with the
 * codes themselves would answer a right guess differently.
 */
function isAboutCodes(query: string, others: { content: string }[]): boolean {
  return (givesSecret(query) || namesCode(query)) && !others.some((f) => names(query, f.content));
}

const COULD_NOT_DELETE =
  "The memory service could not delete that right now. Tell the user it didn't work and to ask again in a moment. They may have to confirm once more.";

/** Whether to hide this memory rather than delete it. A code can't be put back, so it isn't kept. */
const keeps = (ctx: ToolContext, content: string) => ctx.keepForgotten === true && !givesSecret(content);

/** How well a request fits a memory; 1 when it names it, however the text is spaced. */
const likeness = (query: string, content: string) =>
  factKey(query) === factKey(content) ? 1 : contentSimilarity(query, content);

const bestLikeness = (query: string, contents: string[]) => Math.max(0, ...contents.map((c) => likeness(query, c)));

/** Remember what a call settled, for the same request again in this turn. */
function settle(ctx: ToolContext, content: string, result: Record<string, unknown>): Record<string, unknown> {
  ctx.settled = [...(ctx.settled ?? []), { content, result }];
  return result;
}

/** A yes counts only for the person whose memory the preview was about. */
const gateOf = (conversationId: string, userId: string) => `${conversationId}\u0000${userId}`;

/** Record a memory this turn's forget flow touched, so extraction won't re-learn it. */
function noteForgetTargets(ctx: ToolContext | undefined, ...contents: string[]): void {
  if (!ctx || contents.length === 0) return;
  ctx.forgetTargets = [...(ctx.forgetTargets ?? []), ...contents];
}

/**
 * Server-enforced confirmation gate for automation changes. On the first call it
 * records a preview and returns confirmation_required WITHOUT acting. It only lets
 * execution proceed when the SAME tool is called with the SAME (normalized)
 * arguments in a LATER turn — i.e. after the user has replied "yes". No token is
 * carried (tool results aren't persisted to history). Without a conversation
 * (no conversationId/turnId, as on the AI Task path) nobody can confirm, so the
 * change is refused rather than applied unseen.
 */
function gateAutomationChange(
  ctx: ToolContext | undefined,
  toolName: string,
  input: Record<string, unknown>
): { proceed: boolean; response?: unknown } {
  const conversationId = ctx?.conversationId;
  const turnId = ctx?.turnId;
  if (!conversationId || !turnId) {
    return {
      proceed: false,
      response: {
        error:
          "Automations can only be created, changed or deleted in a conversation, where the user " +
          "sees a preview and confirms it. Nothing was changed. Tell the user to ask for it in a " +
          "conversation with the assistant.",
      },
    };
  }

  if (isConfirmed(conversationId, toolName, input, { ...ctx, turnId })) {
    return { proceed: true };
  }

  recordPreview(conversationId, toolName, input, { ...ctx, turnId });
  return {
    proceed: false,
    response: {
      confirmation_required: true,
      preview: describePending(toolName, input),
      message:
        "This is a PREVIEW — nothing has changed yet (this is expected, not an error, so do NOT retry or reformat). Describe it to the user using ONLY what is in \"preview\": NEVER mention a trigger, condition or action that is not literally present there. ALWAYS tell them, in the same breath, which parts of what they asked for are missing from it — read \"preview.notes\" and repeat what it says. If they asked for something this payload does not cover, say so and offer to include it, rather than describing the automation as if it were covered. If the request needs OTHER automations too, preview each of them now, in this same turn — each gets its own preview like this one. Do NOT re-call this tool for THIS same automation in this turn. Then relay all the previews, ask the user to confirm, and STOP. After they reply yes in their NEXT message, call the tool again once PER previewed automation, with the same arguments, to apply them — one yes covers all of them. Never claim any of it is done until that automation's call returns \"success\": true.",
    },
  };
}

/**
 * Holds an automation's triggers, conditions and actions to the exposure list
 * before it is previewed. The preview is what the user says yes to, so a
 * payload that will be refused has to be refused now: caught only when it is
 * applied, it would fail after the user had agreed to it.
 *
 * Returned rather than thrown, so the refusal reaches the model as a plain
 * error and nothing about the confirmation changes.
 */
/**
 * Some models send these fields as a JSON string. Home Assistant can't use a
 * string and the exposure check can't read one, so parse it before either sees
 * it. Works on a copy: the caller's input is replayed to the model in later turns.
 */
function parseAutomationFields(
  input: Record<string, unknown>
): { input: Record<string, unknown> } | { error: string } {
  const parsed = { ...input };
  for (const key of ["trigger", "condition", "action"]) {
    const value = parsed[key];
    if (typeof value !== "string") continue;
    if (!value.trim()) {
      delete parsed[key];
      continue;
    }
    try {
      const data: unknown = JSON.parse(value);
      if (typeof data !== "object" || data === null) throw new Error("not structured data");
      parsed[key] = data;
    } catch {
      return { error: `'${key}' must be a list of objects, not text. Send it again as structured data.` };
    }
  }
  return { input: parsed };
}

async function automationOutOfReach(check: () => Promise<void>): Promise<string | undefined> {
  try {
    await check();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** A text argument, trimmed, or `undefined` when the model sent anything else. */
function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() : undefined;
}

/**
 * Normalize a timestamp to ensure it has timezone info.
 * If the timestamp lacks a Z suffix or ±HH:MM offset, append Z (UTC).
 */
export function normalizeTimestamp(ts: string | undefined): string | undefined {
  if (ts === undefined) return undefined;
  // Already has Z suffix or ±HH:MM / ±HHMM offset
  if (/Z$/i.test(ts) || /[+-]\d{2}:\d{2}$/.test(ts) || /[+-]\d{4}$/.test(ts)) {
    return ts;
  }
  return ts + "Z";
}


export async function handleToolCall(
  ha: HomeAssistantClient,
  toolName: string,
  input: Record<string, unknown>,
  ctx?: ToolContext
): Promise<unknown> {
  const start = Date.now();
  console.log(`[tool] ${toolName} called with: ${describeToolInput(toolName, input)}`);
  // Set once a confirmed automation change is being written to Home Assistant;
  // only a failure after that point hands the confirmation back.
  let committing = false;
  if (ctx?.conversationId && ctx.turnId && (toolName === "forget_memory" || GATED_AUTOMATION_TOOLS.has(toolName))) {
    noteRequest(ctx.conversationId, { ...ctx, turnId: ctx.turnId });
  }

  try {
    let result: unknown;

    switch (toolName) {
      // forAssistant: no credentials or coordinates, see ha/assistant-view.ts.
      case "get_state":
        result = forAssistant(await ha.getState(input.entity_id as string));
        break;

      case "get_entities":
        result = forAssistant(await ha.getEntities(input.domain as string | undefined));
        break;

      case "search_entities":
        result = forAssistant(await ha.searchEntities(input.query as string));
        break;

      case "call_service":
        result = forAssistant(
          await ha.callServiceAsAssistant(
            input.domain as string,
            input.service as string,
            input.entity_id as string | undefined,
            input.data as Record<string, unknown> | undefined
          )
        );
        break;

      case "get_history": {
        const startTime = normalizeTimestamp(input.start_time as string | undefined);
        const endTime = normalizeTimestamp(input.end_time as string | undefined);
        const entityId = input.entity_id as string;
        const history = await ha.getHistory(entityId, startTime, endTime);
        const unit = history.find((e) => e.attributes?.unit_of_measurement)?.attributes
          ?.unit_of_measurement;
        const summary = summarizeHistory(
          entityId,
          history,
          typeof unit === "string" ? unit : undefined
        );
        if (summary.kind === "raw") {
          console.log(`[tool] get_history ${entityId}: ${summary.points.length} readings`);
        } else {
          console.log(
            `[tool] get_history ${entityId}: ${history.length} readings → ` +
              `${summary.buckets.length} × ${summary.bucket_minutes}min ${summary.kind} buckets`
          );
        }
        result = forAssistant(summary);
        break;
      }

      case "create_automation": {
        const parsedFields = parseAutomationFields(input);
        if ("error" in parsedFields) {
          result = parsedFields;
          break;
        }
        input = parsedFields.input;
        const alias = text(input.alias);
        if (!alias) {
          result = { error: "create_automation requires an 'alias' (text)." };
          break;
        }
        if (input.mode !== undefined && typeof input.mode !== "string") {
          result = { error: "'mode' must be text, such as \"single\" or \"restart\"." };
          break;
        }
        if (input.trigger === undefined || input.trigger === null) {
          result = { error: "create_automation requires a 'trigger'." };
          break;
        }
        if (input.action === undefined || input.action === null) {
          result = { error: "create_automation requires an 'action'." };
          break;
        }

        const createRefusal = await automationOutOfReach(() => ha.checkAutomationCreate(input));
        if (createRefusal) {
          result = { error: createRefusal };
          break;
        }

        const gate = gateAutomationChange(ctx, "create_automation", input);
        if (!gate.proceed) {
          result = gate.response;
          break;
        }

        // Enforce the "Nives: " alias prefix idempotently (don't double-prefix).
        const prefixedAlias = /^nives:\s*/i.test(alias) ? alias : `Nives: ${alias}`;
        committing = true;
        const created = await ha.createAutomation({
          alias: prefixedAlias,
          trigger: input.trigger,
          condition: input.condition,
          action: input.action,
          mode: input.mode as string | undefined,
        });
        result = {
          success: true,
          id: created.id,
          entity_id: created.entity_id,
          alias: created.alias,
          summary: `Created automation "${created.alias}" (${created.entity_id}). It is enabled now.`,
        };
        break;
      }

      case "list_automations": {
        const automations = await ha.listAutomations();
        result = automations.map((a) => ({
          entity_id: a.entity_id,
          name: (a.attributes.friendly_name as string) ?? a.entity_id,
          state: a.state, // "on" = enabled, "off" = disabled
          id: a.attributes.id as string | undefined,
        }));
        break;
      }

      case "get_automation": {
        const entityId = text(input.entity_id);
        if (!entityId) {
          result = { error: "get_automation requires an 'entity_id'." };
          break;
        }
        const automations = await ha.listAutomations();
        const target = automations.find((a) => a.entity_id === entityId);
        if (!target) {
          result = { error: `No automation found with entity_id "${entityId}".` };
          break;
        }
        const configId = target.attributes.id as string | undefined;
        if (!configId) {
          result = {
            error: `Automation "${entityId}" can't be read via the API — it isn't stored in automations.yaml (UI/YAML-managed).`,
          };
          break;
        }
        const { hidden, ...settings } = await ha.readAutomation(configId);
        result = {
          entity_id: entityId,
          ...settings,
          ...(hidden.length > 0 && {
            hidden,
            note: "The fields under 'hidden' name devices the user has not exposed to the assistant, so you can't read or replace them. The user can edit them in Home Assistant, or expose those devices and ask again.",
          }),
          ...(settings.blueprint !== undefined && {
            note: "This automation is built from a blueprint, which holds its triggers and actions, so you can't read or change them. The user can edit it in Home Assistant.",
          }),
        };
        break;
      }

      case "delete_automation": {
        const entityId = text(input.entity_id);
        if (!entityId) {
          result = { error: "delete_automation requires an 'entity_id' (text)." };
          break;
        }
        const automations = await ha.listAutomations();
        const target = automations.find((a) => a.entity_id === entityId);
        if (!target) {
          result = { error: `No automation found with entity_id "${entityId}".` };
          break;
        }
        const configId = target.attributes.id as string | undefined;
        if (!configId) {
          result = {
            error: `Automation "${entityId}" can't be deleted via the API — it isn't stored in automations.yaml (UI/YAML-managed).`,
          };
          break;
        }
        // Only what the assistant can see in full: an automation the user built
        // around devices they kept from it may be a safety one, and deleting it
        // reaches those devices just as changing it would.
        const readable = await ha.readAutomation(configId);
        if (readable.hidden.length > 0 || readable.blueprint !== undefined) {
          result = {
            error:
              `"${entityId}" names devices or actions you may not use, so you can't delete it. ` +
              `Nothing was changed. The user can delete it in Home Assistant.`,
          };
          break;
        }
        const gate = gateAutomationChange(ctx, "delete_automation", input);
        if (!gate.proceed) {
          result = gate.response;
          break;
        }
        const name = (target.attributes.friendly_name as string) ?? entityId;
        committing = true;
        await ha.deleteAutomation(configId);
        result = {
          success: true,
          entity_id: entityId,
          name,
          summary: `Deleted automation "${name}".`,
        };
        break;
      }

      case "update_automation": {
        const parsedFields = parseAutomationFields(input);
        if ("error" in parsedFields) {
          result = parsedFields;
          break;
        }
        input = parsedFields.input;
        const entityId = text(input.entity_id);
        if (!entityId) {
          result = { error: "update_automation requires an 'entity_id' (text)." };
          break;
        }
        if (input.alias !== undefined && !text(input.alias)) {
          result = { error: "'alias' must be text." };
          break;
        }
        if (input.mode !== undefined && typeof input.mode !== "string") {
          result = { error: "'mode' must be text, such as \"single\" or \"restart\"." };
          break;
        }
        // Found before the preview, so the exposure check below can compare
        // against what the automation already names.
        const automations = await ha.listAutomations();
        const target = automations.find((a) => a.entity_id === entityId);
        if (!target) {
          result = { error: `No automation found with entity_id "${entityId}".` };
          break;
        }
        const configId = target.attributes.id as string | undefined;
        if (!configId) {
          result = {
            error: `Automation "${entityId}" can't be edited via the API — it isn't stored in automations.yaml (UI/YAML-managed).`,
          };
          break;
        }
        // Overlay only the fields the caller actually provided.
        const changes: Partial<AutomationConfig> = {};
        const newAlias = text(input.alias);
        if (newAlias) changes.alias = /^nives:\s*/i.test(newAlias) ? newAlias : `Nives: ${newAlias}`;
        if (input.trigger !== undefined) changes.trigger = input.trigger;
        if (input.condition !== undefined) changes.condition = input.condition;
        if (input.action !== undefined) changes.action = input.action;
        if (input.mode !== undefined) changes.mode = input.mode as string;
        const updateRefusal = await automationOutOfReach(async () =>
          ha.checkAutomationUpdate(changes, await ha.getAutomationConfig(configId))
        );
        if (updateRefusal) {
          result = { error: updateRefusal };
          break;
        }
        const gate = gateAutomationChange(ctx, "update_automation", input);
        if (!gate.proceed) {
          result = gate.response;
          break;
        }
        committing = true;
        const updated = await ha.updateAutomation(configId, changes);
        result = {
          success: true,
          id: updated.id,
          entity_id: updated.entity_id,
          alias: updated.alias,
          summary: `Updated automation "${updated.alias}" (${updated.entity_id}).`,
        };
        break;
      }

      case "list_services":
        result = await ha.listServices(input.domain as string | undefined);
        break;

      case "forget_memory":
        result = await (ctx?.memory
          ? oneAtATime(ctx.memory, () => forgetMemory(input, ctx))
          : forgetMemory(input, ctx));
        break;

      default:
        result = { error: `Unknown tool: ${toolName}` };
    }

    const elapsed = Date.now() - start;
    console.log(`[tool] ${toolName} completed in ${elapsed}ms`);
    return result;
  } catch (error) {
    const elapsed = Date.now() - start;
    const message = error instanceof Error ? error.message : String(error);
    console.log(`[tool] ${toolName} failed in ${elapsed}ms: ${describeToolFailure(toolName, input, error)}`);

    // A gated change only reaches Home Assistant once the user has confirmed
    // it, and that confirmation was consumed on the way in. If writing it then
    // failed, hand the confirmation back so the corrected retry applies without
    // another preview: the user is not asked the same question twice for one
    // yes. Only a failure while writing counts.
    if (committing && GATED_AUTOMATION_TOOLS.has(toolName) && ctx?.conversationId) {
      rearmConfirmation(ctx.conversationId, toolName, input, ctx.arrived ?? 0);
      return {
        error: message,
        message:
          "Nothing was changed. The user's confirmation still stands: fix the payload and call this tool again with the corrected arguments — it will apply immediately, without another preview. Do NOT ask the user to confirm again.",
      };
    }
    return { error: message };
  }
}

/** Handles forget_memory: finds the one memory that is meant, asks, and forgets it after a yes. */
async function forgetMemory(input: Record<string, unknown>, ctx?: ToolContext): Promise<Record<string, unknown>> {
  const query = (input.query as string | undefined)?.trim();
  if (!query) {
    return { error: "forget_memory requires a 'query' — the exact text of the remembered fact." };
  }
  if (!ctx?.memory || !ctx.userId) {
    return { error: "Memory is not available for this request, so nothing can be forgotten." };
  }

  const { memory, userId } = ctx;
  const stored = await memory.getFacts(userId);
  // The model doesn't see a saved code or password, so nothing here may show it one either:
  // "forget the door code" would have it read out. Whoever names it by its exact text knows it.
  const withheld = stored.filter((f) => givesSecret(f.content) && !names(query, f.content));
  const facts = stored.filter((f) => !withheld.includes(f));
  const kept = await memory.getReplaced(userId);
  const inUse = new Map(stored.map((f) => [factKey(f.content), f.content]));
  // What is no longer in use: still kept, or gone since the user was asked about it. Without a
  // conversation nobody can be asked about any of it.
  const asked = ctx.conversationId ? pendingMemories(gateOf(ctx.conversationId, userId)) : [];
  const settled = (ctx.settled ?? []).filter(({ content }) => !inUse.has(factKey(content)));
  const isSettled = (text: string) => settled.find(({ content }) => factKey(content) === factKey(text));
  const hidden = ctx.conversationId
    ? [...asked, ...kept.map((r) => r.content)].filter((c) => !inUse.has(factKey(c)) && !isSettled(c))
    : [];

  // Before matching anything: does this name a memory that was previewed and
  // removed in the meantime, or one that was forgotten before? Then never
  // re-target whatever is left.
  const notInUse = await notInUseResult(input, ctx, memory, userId, query, hidden, kept);
  if (notInUse) return notInUse;

  // What this turn has settled is matched as if it were still there. Without it the same request
  // again, or one that could have been about either of two, would land on the next most similar
  // memory, and if the user was asked about that one before, their yes would delete it too.
  const gone = settled.map(({ content }) => ({ id: "", content, createdAt: new Date(0) }));
  const resolution = resolveForgetQuery(query, [...facts, ...gone]);
  if (withheld.length > 0 && isAboutCodes(query, [...facts, ...gone])) {
    return { no_match: true, message: WITHHELD };
  }
  // One no longer in use may fit better than any that is. It has to be named exactly, in another call.
  // Codes are left out: they aren't repeated to whoever is asking.
  const similar = hidden.filter((c) => likeness(query, c) >= SUGGESTION_THRESHOLD && !givesSecret(c));
  const best = bestLikeness(query, similar);

  if (resolution.status === "none" || (best >= MATCH_THRESHOLD && best > bestLikeness(query, [...facts, ...gone].map((f) => f.content)))) {
    const candidates =
      resolution.status === "none"
        ? resolution.suggestions
        : (resolution.status === "match" ? [resolution.group] : resolution.candidates).map((c) => c.content);
    const suggestions = [...new Map([...similar, ...candidates].map((text) => [factKey(text), text])).values()]
      .sort((x, y) => likeness(query, y) - likeness(query, x))
      .slice(0, MAX_CANDIDATES);
    // Near-misses are still forget-flavored: keep the extractor from
    // learning them off this turn's transcript.
    noteForgetTargets(ctx, ...suggestions);
    // It may be there under other words, and only the page can show that.
    const forgottenBefore = kept.some((r) => r.forgotten);
    return {
      no_match: true,
      suggestions,
      message:
        (forgottenBefore
          ? "Some memories were forgotten in the last 30 days and are still listed on the Nives page in Home Assistant's sidebar. When you tell the user that you don't have this memory, add that it may be one of those, and that it can be put back or deleted for good there. If an earlier reply said that it was forgotten, that was RIGHT: do NOT take it back. "
          : "") +
        (withheld.length > 0
          ? "Some saved memories give a code, PIN or password; you can't see those. If that is what the user means, NEVER say that none is saved: tell them to look on the Nives page in Home Assistant's sidebar, where it is listed without its text and can be forgotten. "
          : "") +
        "No remembered fact matches that. NOTHING was deleted. Do NOT retry with reworded guesses. If the user was trying to change YOUR name or personality, stop using this tool entirely — that is not a stored memory and never will be; tell them to set the \"Custom Prompt\" field on the Nives add-on's Configuration tab (Settings → Apps → Nives → Configuration), writing just the personality they want, which applies once the add-on restarts. " +
        (similar.length === 0
          ? "If you already previewed this exact memory earlier in this conversation, it is simply GONE ALREADY — tell the user it is no longer stored, which is what they asked for; do NOT report a failure or say you couldn't find it. Otherwise: if exactly one"
          : "Some of 'suggestions' are no longer in use, but only this tool can say what became of them: if exactly one") +
        " of 'suggestions' is clearly the memory the user means, call forget_memory once more with that suggestion's exact text (it deletes nothing without the user's yes, and says so if this memory is no longer in use); if none is, tell the user you don't have that memory — never delete something merely similar.",
    };
  }

  const found = resolution.status === "match" ? [resolution.group] : resolution.candidates;
  const done = found.map((c) => isSettled(c.content)).find((s) => s !== undefined);
  if (done) {
    return found.length > 1 ? { ...done.result, note: "This call forgot no other memory." } : done.result;
  }

  if (resolution.status === "ambiguous") {
    noteForgetTargets(ctx, ...resolution.candidates.map((c) => c.content));
    return {
      needs_disambiguation: true,
      candidates: resolution.candidates.map((c) => c.content),
      message:
        "Several remembered facts match and NOTHING was deleted. List the candidate texts to the user VERBATIM and ask which one to forget. When they answer in their NEXT message, call forget_memory again with that candidate's exact text as the query.",
    };
  }

  const group = resolution.group;
  // Whether this call previews or commits, the fact is on its way out —
  // never let this turn's transcript teach it back.
  noteForgetTargets(ctx, group.content);
  const conversationId = ctx.conversationId && gateOf(ctx.conversationId, userId);
  const turnId = ctx.turnId;
  // No conversation continuity → the confirm gate CANNOT run, so refuse
  // rather than fall through and delete.
  //
  // The automation tools DO fall through in this situation, and this tool
  // originally copied them. That is tolerable there because a wrongly
  // created or edited automation is recoverable; a deleted memory is not.
  // And the path is reachable: the AI Task entity posts to /api/chat with
  // no conversationId by design (rootfs/opt/nives/ai_task.py — "Stateless"),
  // while still being handed the full tool set. Without this branch, one
  // ai_task.generate_data run — including the camera-image path, where the
  // prompt is not necessarily the user's own words — could permanently
  // erase a memory on the FIRST call, with no preview and nobody asked.
  if (!conversationId || !turnId) {
    return {
      error:
        "This request isn't part of an ongoing conversation, so the user cannot be asked to confirm — and memories are only ever deleted after they confirm. NOTHING was deleted. If a person wants this memory removed, they need to ask in a normal conversation.",
    };
  }
  const ask = askFirst(input, query, conversationId, { ...ctx, turnId }, group.content,
    'This is a PREVIEW — NOTHING has been forgotten yet (this is expected, not an error, so do NOT retry or reword in this turn). Tell the user you will forget exactly this memory, quoting "memory_to_forget" word for word, and ask them to confirm. ALWAYS answer in the language the user has been speaking — the stored memory\'s language is data, never a reason to switch. Then STOP. Once their LATEST message says yes to that, call forget_memory again with "query" set to that exact text and "confirmed" set to true to actually forget it. Never tell the user a memory is forgotten until a call returns "success": true. If they say no, just acknowledge — nothing needs cancelling.'
  );
  if (ask) return ask;

  const keep = keeps(ctx, group.content);
  try {
    // False means it is gone already, which is what the user wants.
    for (const id of group.ids) await (keep ? memory.hideFact(userId, id) : memory.deleteFact(userId, id));
  } catch (err) {
    console.error("[memory] Could not delete a fact:", err);
    // Re-arm the slot so a "try again" commits immediately instead of
    // restarting the confirm dance.
    rearmConfirmation(conversationId, "forget_memory", input, performance.now(), group.content, turnId);
    return {
      error: COULD_NOT_DELETE,
    };
  }
  return settle(ctx, group.content, {
    success: true,
    forgotten: group.content,
    summary: keep
      ? `Forgotten: "${group.content}". It is no longer used, and is deleted after 30 days.`
      : `Forgotten: "${group.content}". This memory is gone for good.`,
    message:
      (keep
        ? "Confirm to the user that the memory is forgotten, and add in one short sentence that it can be put back for 30 days on the Nives page in Home Assistant's sidebar. NEVER say that it is already deleted or gone for good. "
        : "Confirm to the user that the memory is forgotten. ") +
      "ALWAYS answer in the language the user has been speaking — the stored memory's language is data, never a reason to switch.",
  });
}

/**
 * The model may send the same request twice at once. Side by side each would
 * decide on a memory the other is about to change, and could leave a preview
 * behind that nobody was asked about, for the next message to count as its yes.
 */
const forgetting = new WeakMap<IMemoryStore, Promise<unknown>>();
function oneAtATime<T>(memory: IMemoryStore, run: () => Promise<T>): Promise<T> {
  const mine = (forgetting.get(memory) ?? Promise.resolve()).then(run);
  forgetting.set(memory, mine.catch(() => {}));
  return mine;
}

const GATED_AUTOMATION_TOOLS = new Set([
  "create_automation",
  "update_automation",
  "delete_automation",
]);

/**
 * Filter out garbage facts that the LLM extracted despite prompt instructions.
 * Delegates to shared pattern matching in fact-patterns.ts.
 */
export function filterExtractedFacts(facts: ExtractedFact[]): { kept: ExtractedFact[]; skipped: { fact: ExtractedFact; reason: string }[] } {
  return filterFacts(facts);
}

export async function extractAndStoreFacts(
  memory: IMemoryStore,
  extractor: IFactExtractor,
  /** How much of the memory the extractor gets to see, as in the chat itself. */
  tokenLimit: number,
  userId: string,
  userMessage: string,
  assistantResponse: string,
  /**
   * Memories this turn's forget_memory calls touched (see ToolContext). Any
   * extracted fact resembling one of these is dropped — otherwise "forget that
   * my name is Jure" teaches "User's name is Jure" straight back, under a new
   * id, and the user watches a deleted memory reappear. Everything else in the
   * same turn ("…my name is now HAL 9000") is stored as usual.
   */
  forgetTargets: string[] = [],
  /** `memory.mark()` from when the turn began. */
  since = memory.mark()
): Promise<number> {
  if (memory.goneSince(userId, since) === null) return 0;
  const existingFacts = await memory.getFactsWithinTokenLimit(userId, tokenLimit, userMessage);

  const extractedFacts = await extractor.extract(
    userMessage,
    assistantResponse,
    existingFacts
  );

  // Filter out garbage
  const { kept, skipped } = filterExtractedFacts(extractedFacts);

  for (const { reason } of skipped) {
    console.debug(`[filter] Skipped a fact for ${userId}: ${reason}`);
  }

  // This runs beside the conversation, so the memory may have changed under it.
  const gone = memory.goneSince(userId, since);
  if (gone === null) {
    console.log(`[memory] Learned nothing for ${userId}: the memory was cleared or moved meanwhile`);
    return 0;
  }
  const targets = [
    ...forgetTargets,
    ...gone.filter((earlier) => !forgetTargets.some((target) => saysAgain(earlier, target, userMessage))),
  ];
  const survivors =
    targets.length === 0
      ? kept
      : kept.filter((fact) => {
          const hit = targets.find((target) => looksLikeRelearn(fact.content, target, userMessage));
          if (hit) {
            console.log(`[memory] extraction dropped a fact for ${userId}: it re-learns a memory just forgotten`);
            return false;
          }
          return true;
        });

  if (survivors.length === 0) return 0;

  const ids = await memory.addFacts(userId, survivors);
  const replaced = survivors.reduce((sum, fact) => sum + (fact.replaces?.length ?? 0), 0);
  console.log(`[memory] Stored ${ids.length} facts for ${userId}, replacing ${replaced}`);

  return ids.length;
}
