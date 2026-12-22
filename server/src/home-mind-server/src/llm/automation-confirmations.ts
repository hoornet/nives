/**
 * Server-enforced confirmation gate for automation changes (create/update/delete).
 *
 * Constraints learned the hard way:
 *  - The conversation store persists only final user/assistant TEXT, never tool
 *    calls/results — so a confirmation token returned in a tool result cannot
 *    survive to the next turn (the model can't echo it back). [killed v2.1.9]
 *  - The model reformats automation args wildly between calls (action as array vs
 *    object, service vs service_data, notify.x vs x+domain, alias case…), so
 *    fingerprinting the full payload almost never matches across turns → endless
 *    re-preview loop. [killed v2.1.10]
 *
 * So: the confirmation signal is "the same tool was previewed for this
 * conversation in an EARLIER turn" (i.e. the user has since replied), scoped by
 * one stable identity string that the model does NOT reformat — entity_id for
 * update/delete, the normalized alias for create — so confirming one automation
 * can't accidentally act on a different one. The full payload is still never
 * compared. The per-turn nonce blocks confirming in the same turn a preview was
 * shown.
 */

import { factKey } from "../memory/fact-resolution.js";

interface PendingPreview {
  conversationId: string;
  /** The text of the memory it is about, as stored, for quoting it. */
  memory?: string;
  turnId: string;
  createdAt: number;
  /** When that turn ended with words of the model. What nobody was shown, nobody can have agreed to. */
  shownAt?: number;
}

/** A turn of the conversation, as far as it tells a yes from a request. */
export interface Turn {
  /** A nonce unique to this turn. */
  turnId: string;
  /** When the message came in, by `performance.now()`. */
  arrived?: number;
  message?: string;
  /** How the assistant's message before it ended up: nothing if the user opened the conversation. */
  previous?: "question" | "statement";
}

/** What was said, without case and punctuation: speech recognition varies both. */
function wording(message = ""): string {
  // Up and down again makes "Straße" and "STRASSE" the same.
  const text = message.normalize("NFKC").toUpperCase().toLowerCase();
  return text.match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? text.replace(/[\p{P}\p{C}\p{M}\s]/gu, "");
}

/** Nothing anyone can see or hear: spaces and invisible characters. */
export const isBlank = (text: string): boolean => !/[^\s\p{C}]/u.test(text);

/**
 * Whether this message can be the user's answer to the preview: it came after
 * the user saw it, and is not the request sent again.
 */
function answers(entry: PendingPreview, turn: Turn): boolean {
  if (entry.turnId === turn.turnId || entry.shownAt === undefined || saysNothingAbout(entry, turn)) return false;
  return !isRequest(conversationOf(entry.conversationId), turn);
}

/** An empty message, or one that came in before the preview was shown: the preview stays as it is. */
function saysNothingAbout(entry: PendingPreview, turn: Turn): boolean {
  if (entry.shownAt === undefined) return false;
  return (turn.arrived ?? Infinity) < entry.shownAt || (turn.message !== undefined && wording(turn.message) === "");
}

/**
 * What was said when something that needs a yes was asked for, by conversation
 * and wording: the same words again are the request sent once more, by a client
 * or an impatient user, also when the model had asked which one was meant or
 * had said nothing in between.
 *
 * But the user may have been answering already: "Reply yes to go on." "Yes."
 * makes the model call the tool, and the same "Yes." then has to count. So a
 * few words after a question are no request, and where it is unclear the user
 * is asked once more, not forever. Only what opened the conversation can't have
 * been an answer.
 */
interface Request {
  conversationId: string;
  /** The turn it was first said in. */
  turnId: string;
  /** It turned out to be a yes in that turn, so it may be one again. */
  wasYes: boolean;
  opening: boolean;
  /** The turn in which it was not taken for a yes. The next time it is. */
  refusedIn?: string;
  at: number;
}
const requests = new Map<string, Request>();

/** A memory's previews also carry whose memory it is, after a NUL. */
const conversationOf = (conversationId: string) => conversationId.split("\u0000")[0];

const requestKey = (conversationId: string, turn: Turn) => JSON.stringify([conversationId, wording(turn.message)]);

function requestsIn(conversationId: string): Request[] {
  return [...requests.values()].filter((request) => request.conversationId === conversationId);
}

/** Call when a tool that needs a yes is used, whether or not it gets as far as a preview. */
export function noteRequest(conversationId: string, turn: Turn): void {
  const now = Date.now();
  pruneExpired(now);
  // What was asked for stays known for as long as the user goes on about it.
  for (const request of requestsIn(conversationId)) request.at = now;
  const said = wording(turn.message);
  const known = requests.get(requestKey(conversationId, turn));
  if (said === "" || (known && (!known.wasYes || known.turnId === turn.turnId))) return;
  if (turn.previous === "question" && said.split(" ").length <= 3) return;
  noteMessage(conversationId, turn, false);
}

/** Something new was asked for or agreed to: whatever was said before gets asked about afresh. */
function noteMessage(conversationId: string, turn: Turn, wasYes: boolean): void {
  for (const request of requestsIn(conversationId)) request.refusedIn = undefined;
  const opening = turn.previous === undefined && !wasYes;
  const { turnId } = turn;
  requests.set(requestKey(conversationId, turn), { conversationId, turnId, wasYes, opening, at: Date.now() });
}

/** Whether this message, which came after the user was asked, is the request again rather than an answer. */
function isRequest(conversationId: string, turn: Turn): boolean {
  const known = requests.get(requestKey(conversationId, turn));
  if (!known || known.wasYes || known.turnId === turn.turnId) return false;
  if (known.opening) return true;
  known.refusedIn ??= turn.turnId;
  return known.refusedIn === turn.turnId;
}

/** Whether something previewed in this turn still has to be put to the user. */
export function hasUnshown(turnId: string): boolean {
  return [...pending.values()].some((entry) => entry.turnId === turnId && entry.shownAt === undefined);
}

/** A tool result the user has to answer: nothing has been done yet, so silence or "Done." would mislead. */
export function awaitsUser(result: unknown): boolean {
  const fields = (result ?? {}) as Record<string, unknown>;
  return Boolean(fields.confirmation_required || fields.needs_disambiguation || fields.no_match);
}

/**
 * The model answered in this turn. That it asked about what it previewed is
 * taken from the prompt; the wording, in any language, can't be checked here.
 */
export function markShown(turnId: string): void {
  for (const entry of pending.values()) if (entry.turnId === turnId) entry.shownAt ??= performance.now();
}

const TTL_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Keyed by conversation + tool + identity, so SEVERAL changes can be pending at
 * once. It used to be one slot per conversation, which silently could not
 * survive a request that needs two automations:
 *
 *   preview "cooling on"  → slot = cooling-on
 *   preview "cooling off" → slot = cooling-off   (overwrote cooling-on)
 *   user says yes
 *   create "cooling on"   → slot holds cooling-off → mismatch → re-preview,
 *                           overwriting cooling-off
 *   create "cooling off"  → slot holds cooling-on  → mismatch → re-preview …
 *
 * — an infinite confirmation loop that never creates anything. Observed live:
 * five rounds of "shall I create these?" and an empty automations.yaml. It only
 * showed up once 2.4.5 started telling the model to build both halves of an
 * "on above X, off below Y" request in one go; before that it made one
 * automation at a time and a single slot was enough.
 */
const pending = new Map<string, PendingPreview>();

/** NUL-separated (spelled as an escape — a literal control byte here makes git
 * treat this file as binary and kills diffs). NUL cannot appear in a
 * conversation id, tool name or entity_id. */
function slotKey(
  conversationId: string,
  toolName: string,
  input: Record<string, unknown>,
  memory?: string
): string {
  const identity = memory === undefined ? identityKey(toolName, input) : factKey(memory);
  return `${conversationId}\u0000${toolName}\u0000${identity}`;
}

function pruneExpired(now: number): void {
  for (const [key, entry] of pending) {
    if (now - entry.createdAt > TTL_MS) pending.delete(key);
  }
  for (const [key, request] of requests) {
    if (now - request.at > TTL_MS) requests.delete(key);
  }
}

/**
 * Normalize an alias down to the part the model keeps stable across turns.
 * It reliably reformats structure (trigger/action shape) but echoes the alias
 * back as words; the two observed drifts are the auto-added "Nives: " prefix
 * and casing, both of which this strips.
 */
function normalizeAlias(alias: unknown): string {
  return String(alias ?? "")
    .trim()
    .replace(/^nives:\s*/i, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Stable identity for a change. update/delete are keyed by entity_id; create is
 * keyed by normalized alias.
 *
 * Create used to have no identity at all, which meant ANY create in a later turn
 * confirmed ANY earlier create preview: "make a sunset light automation" →
 * preview → "no, forget it, turn the heating off at 11pm instead" → committed
 * the heating automation without ever asking. Scoping by alias closes that
 * without reintroducing the v2.1.10 payload-fingerprint loop — a mismatch just
 * re-previews (one extra confirmation prompt), it does not fail.
 */
function identityKey(toolName: string, input: Record<string, unknown>): string {
  if (toolName === "update_automation" || toolName === "delete_automation") {
    return String(input.entity_id ?? "").trim();
  }
  if (toolName === "create_automation") {
    return normalizeAlias(input.alias);
  }
  // Unknown tools collapse to one slot per conversation — the create-side loop
  // bug all over again. A tool whose identity can't be derived from its input
  // (e.g. forget_memory, whose stable identity is the RESOLVED fact content,
  // not the raw query the model rewords between turns) must pass
  // that text to isConfirmed/recordPreview instead of relying on this.
  return "";
}

/**
 * Words that carry no identity: the model adds and drops them freely when it
 * rewords an alias ("Close bedroom window for VOC test" → "Reminder to close
 * the bedroom window for the VOC test").
 */
const ALIAS_STOPWORDS = new Set([
  "a", "an", "the", "to", "for", "of", "and", "or", "at", "in", "on", "with",
  "my", "our", "your", "automation", "reminder", "remind", "me", "please",
]);

function aliasTokens(identity: string): Set<string> {
  return new Set(
    identity
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 0 && !ALIAS_STOPWORDS.has(t))
  );
}

/** Jaccard overlap of the words that carry identity, 0..1. */
function aliasSimilarity(a: string, b: string): number {
  const ta = aliasTokens(a);
  const tb = aliasTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

/**
 * How alike two create aliases must be to count as the same automation. The
 * observed drift ("Close bedroom window for VOC test" → "…VOC spike test",
 * "Reminder to close …") scores 0.8+; an on/off pair ("cooling on above 24" /
 * "cooling off below 20") scores 0.14; an unrelated request scores 0.
 */
const ALIAS_MATCH_THRESHOLD = 0.5;

/**
 * True if this same change was previewed for this conversation in an EARLIER turn
 * (so the user has since replied) — and consume that preview. Payload formatting
 * is intentionally NOT compared; update/delete are matched by entity_id.
 *
 * Create is matched by alias, and the alias turned out not to be perfectly
 * stable either: live on 2026-09-04 the model previewed "Close bedroom window
 * for VOC test", then confirmed under "Reminder to close bedroom window for VOC
 * test", then "Close bedroom window for VOC spike test" — four previews, four
 * yeses, nothing created. So when no slot matches the alias exactly, the
 * nearest pending create from an earlier turn is taken if it is clearly the
 * same automation by its content words. Two genuinely different pending
 * creates (an on/off pair) stay apart because their words barely overlap.
 */
export function isConfirmed(
  conversationId: string,
  toolName: string,
  input: Record<string, unknown>,
  turn: Turn,
  memory?: string
): boolean {
  const key = slotKey(conversationId, toolName, input, memory);
  const entry = pending.get(key);
  if (entry) {
    if (Date.now() - entry.createdAt > TTL_MS) {
      pending.delete(key);
      return false;
    }
    // A later turn → a real user reply happened in between.
    if (answers(entry, turn)) {
      pending.delete(key);
      noteMessage(conversationOf(conversationId), turn, true);
      return true;
    }
    return false;
  }

  if (toolName !== "create_automation" || memory !== undefined) return false;

  const wanted = normalizeAlias(input.alias);
  const prefix = slotKey(conversationId, toolName, {}, "");
  const now = Date.now();
  let bestKey: string | undefined;
  let bestScore = 0;
  for (const [candidateKey, candidate] of pending) {
    if (!candidateKey.startsWith(prefix)) continue;
    if (now - candidate.createdAt > TTL_MS) {
      pending.delete(candidateKey);
      continue;
    }
    const score = aliasSimilarity(wanted, candidateKey.slice(prefix.length));
    if (score >= ALIAS_MATCH_THRESHOLD && score > bestScore && answers(candidate, turn)) {
      bestScore = score;
      bestKey = candidateKey;
    }
  }
  if (bestKey !== undefined) {
    pending.delete(bestKey);
    noteMessage(conversationOf(conversationId), turn, true);
    return true;
  }
  return false;
}

/** Whether the user was asked about this and has written since. Unlike isConfirmed it uses nothing up. */
export function wasAsked(conversationId: string, toolName: string, turn: Turn, memory: string): boolean {
  const entry = pending.get(slotKey(conversationId, toolName, {}, memory));
  return entry !== undefined && Date.now() - entry.createdAt <= TTL_MS && answers(entry, turn);
}

/**
 * Put a consumed confirmation back after the confirmed change FAILED to apply
 * (Home Assistant rejected the payload, say). The user already said yes; the
 * model's corrected retry, in this same turn or the next, must go straight
 * through rather than start the preview dance again. Live on 2026-09-04: a
 * confirmed create failed on a malformed `at`, the model fixed it and called
 * again immediately, and got a fresh preview because the slot was gone.
 *
 * The slot is stored with an empty turn id, which no real turn equals, so the
 * "earlier turn" rule passes for whichever turn retries. With the turn's own id
 * only a later turn may retry: a memory that could not be deleted. A message
 * that came in before `since` may not: it knew nothing of the yes or the failure.
 */
export function rearmConfirmation(
  conversationId: string,
  toolName: string,
  input: Record<string, unknown>,
  since: number,
  memory?: string,
  turnId = ""
): void {
  pending.set(slotKey(conversationId, toolName, input, memory), {
    conversationId,
    turnId,
    createdAt: Date.now(),
    shownAt: since,
    memory,
  });
}

/** Where the same automation was previewed in an earlier turn under another alias: one yes must not create it twice. */
function reworded(conversationId: string, input: Record<string, unknown>, turn: Turn): string[] {
  const prefix = slotKey(conversationId, "create_automation", {}, "");
  const alias = normalizeAlias(input.alias);
  return [...pending]
    .filter(([key, entry]) => key.startsWith(prefix) && entry.turnId !== turn.turnId)
    .map(([key]) => key)
    .filter((key) => aliasSimilarity(alias, key.slice(prefix.length)) >= ALIAS_MATCH_THRESHOLD);
}

/** Record that a change was previewed (awaiting the user's confirmation). */
export function recordPreview(
  conversationId: string,
  toolName: string,
  input: Record<string, unknown>,
  turn: Turn,
  memory?: string
): void {
  const key = slotKey(conversationId, toolName, input, memory);
  const earlier = [key, ...(toolName === "create_automation" ? reworded(conversationId, input, turn) : [])];
  if (earlier.some((k) => pending.has(k) && saysNothingAbout(pending.get(k)!, turn))) return;
  // The model's own retry in the turn that failed (see rearmConfirmation) changes nothing either.
  const own = pending.get(key);
  if (own?.turnId === turn.turnId && own.shownAt !== undefined) return;
  for (const k of earlier) pending.delete(k);
  noteRequest(conversationOf(conversationId), turn);
  pending.set(key, { conversationId, turnId: turn.turnId, createdAt: Date.now(), memory });
}

/**
 * The memories with a live preview in this conversation, as they were stored.
 *
 * forget_memory uses this to notice that the memory it previewed has since
 * disappeared — the fact extractor's own replace-on-update path can delete it
 * between the preview and the user's "yes". Without this the confirm call
 * re-resolves the query against what's left and lands on the REPLACEMENT
 * ("User's name is Jure" → "User's name is HAL 9000" scores 0.73), so the
 * assistant offers to forget the name the user just set.
 */
export function pendingMemories(conversationId: string): string[] {
  const now = Date.now();
  const prefix = slotKey(conversationId, "forget_memory", {}, "");
  const found: string[] = [];
  for (const [key, entry] of pending) {
    if (!key.startsWith(prefix)) continue;
    if (now - entry.createdAt > TTL_MS) {
      pending.delete(key);
      continue;
    }
    if (entry.memory !== undefined) found.push(entry.memory);
  }
  return found;
}

/** Drop one specific pending preview (e.g. what it referred to is already gone). */
export function clearIdentity(conversationId: string, toolName: string, memory: string): void {
  pending.delete(slotKey(conversationId, toolName, {}, memory));
}

/** Drop ALL of a conversation's pending previews (e.g. the user changed their mind). */
export function clearConfirmation(conversationId: string): void {
  for (const [key, entry] of pending) {
    if (conversationOf(entry.conversationId) === conversationId) pending.delete(key);
  }
  for (const [key, request] of requests) {
    if (request.conversationId === conversationId) requests.delete(key);
  }
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** The kind of each trigger/condition, tolerating both `platform:` and `trigger:`/`condition:` keys. */
function kindsOf(value: unknown, ...keys: string[]): string[] {
  return asArray(value).map((entry) => {
    const obj = (entry ?? {}) as Record<string, unknown>;
    for (const key of keys) {
      if (obj[key] !== undefined) return String(obj[key]).toLowerCase();
    }
    return "";
  });
}

/**
 * Structural warnings about what the payload will and won't do.
 *
 * These exist because the preview alone was not enough. A real session: the user
 * asked for cooling "when I'm at home", between 20:00 and 22:00, that switches
 * off again at 20°C. What got created was a bare 20:00 time trigger with one
 * numeric_state condition — no presence, no time window, no switch-off — and the
 * model told the user it had included a 20:00–22:00 check. The payload shown in
 * the preview was correct and complete; an absent `condition` key simply reads
 * as nothing worth mentioning, so it went unmentioned.
 *
 * So state the absences as facts the model has to account for, rather than
 * leaving them as missing keys.
 */
export function previewNotes(input: Record<string, unknown>): string[] {
  const notes: string[] = [];

  if (asArray(input.condition).length === 0) {
    notes.push(
      "This automation has NO conditions. It will run every single time the trigger fires — regardless of who is home, the time of day, or any other state. If the user asked for any such restriction, it is NOT in this automation and you must say so."
    );
  }

  const triggerKinds = kindsOf(input.trigger, "platform", "trigger");
  const conditionKinds = kindsOf(input.condition, "condition");
  if (
    triggerKinds.length > 0 &&
    triggerKinds.every((kind) => kind === "time") &&
    conditionKinds.includes("numeric_state")
  ) {
    notes.push(
      "The only trigger is a fixed time, so the numeric value is checked once, at that instant, and never again. If it crosses the threshold later it will NOT run. If the user wants it to react whenever the value changes, a numeric_state trigger has to be added as well — say this plainly rather than implying a window is covered."
    );
  }

  // Triggers are independent: each one fires the automation on its own. A
  // numeric_state TRIGGER therefore does not gate the time trigger next to it —
  // only a CONDITION gates every path. Live consequence (2026-07-27): "cool the
  // bedroom 20:00-22:00 if over 22C" got a numeric trigger + a 20:00 trigger and
  // no numeric condition, so at 20:00 sharp the AC switched on regardless of
  // temperature — and when asked to fix it, the model refused, reasoning the
  // threshold was "already covered" because it saw the trigger.
  if (
    triggerKinds.includes("time") &&
    triggerKinds.includes("numeric_state") &&
    !conditionKinds.includes("numeric_state")
  ) {
    notes.push(
      "This automation has BOTH a fixed-time trigger and a value-threshold trigger, but NO value condition. Triggers fire independently, so at the fixed time the action runs REGARDLESS of the value — the threshold on the other trigger does not protect it. If the action should only happen past the threshold, the same threshold must ALSO be a condition."
    );
  }

  return notes;
}

/** Build a compact, human-readable preview of a pending automation change. */
export function describePending(
  toolName: string,
  input: Record<string, unknown>
): Record<string, unknown> {
  switch (toolName) {
    case "create_automation":
      return {
        action: "create automation",
        alias: input.alias,
        trigger: input.trigger,
        // Explicit, not absent: a missing key is easy to narrate straight past.
        condition: input.condition ?? "(none — runs unconditionally)",
        do: input.action,
        mode: input.mode,
        notes: previewNotes(input),
      };
    case "update_automation": {
      const FIELDS = ["alias", "trigger", "condition", "action", "mode"];
      const changes: Record<string, unknown> = {};
      for (const key of FIELDS) {
        if (input[key] !== undefined) changes[key] = input[key];
      }
      const changed = FIELDS.filter((key) => input[key] !== undefined);
      const untouched = FIELDS.filter((key) => input[key] === undefined);
      const notes: string[] = [];
      // Enumerate what this update does NOT do, in words. Live consequence
      // (2026-07-27): asked to lift a time window off an automation, the model
      // sent payloads that only ever replaced `trigger`, while telling the user
      // the window was removed. The preview showed the changes accurately —
      // but nothing stated that `condition` was untouched, so the narration
      // went unchallenged and a successful no-op was reported as the fix.
      if (untouched.length > 0) {
        notes.push(
          `This update changes ONLY: ${changed.join(", ") || "(nothing)"}. It does NOT touch: ${untouched.join(", ")} — those stay exactly as they are. If the user asked for a change to one of those fields, this update does NOT deliver it; say so instead of describing it as done.`
        );
      }
      // An update only replaces the fields it passes, so an absent condition
      // here means "unchanged" — unlike create, no warning for that. But a
      // condition passed as an EMPTY array/null strips every condition off the
      // existing automation, which is almost never what the user asked for.
      if (input.condition !== undefined && asArray(input.condition).length === 0) {
        notes.push(
          "This update REMOVES ALL conditions from the automation — it will then run every time its trigger fires, regardless of who is home or the time of day. If the user only wanted to change something else, do not pass the condition field at all."
        );
      }
      return { action: "update automation", entity_id: input.entity_id, changes, notes };
    }
    case "delete_automation":
      return { action: "delete automation", entity_id: input.entity_id };
    default:
      return { action: toolName, input };
  }
}
