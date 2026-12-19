/**
 * Deterministic resolution of a "forget this memory" query to stored facts.
 *
 * The chat model is instructed to pass the fact's content VERBATIM (it sees the
 * bullets in its system prompt), so the exact-match path is the common case.
 * Fuzzy matching (Dice coefficient over token sets) exists for the first call in
 * a conversation, where the model may only have the user's paraphrase to go on.
 * Pure functions, no I/O — the tool handler owns fetching and deletion.
 */

import type { Fact } from "./types.js";

/** Best group must score at least this to count as a match at all. */
export const MATCH_THRESHOLD = 0.6;
/** A runner-up within this gap of the best (and above threshold) forces disambiguation. */
export const AMBIGUITY_GAP = 0.15;
/** Below MATCH_THRESHOLD but at/above this, near-misses are offered as suggestions. */
export const SUGGESTION_THRESHOLD = 0.35;
/** Cap on candidates/suggestions returned — more than this overwhelms voice replies. */
export const MAX_CANDIDATES = 4;

/**
 * Similarity at which post-turn extraction treats a newly extracted fact as
 * re-learning a memory the user just forgot, and drops it.
 *
 * Deliberately much stricter than MATCH_THRESHOLD. A REPLACEMENT keeps the
 * frame and changes the value — "User's name is Jure" → "User's name is HAL
 * 9000" scores 0.73 — and must survive, because "forget I'm Jure, I'm HAL now"
 * is the single most likely way this feature gets used (it is literally issue
 * #54). A RE-LEARN restates the same claim — "The user's name is Jure" scores
 * 0.91 — and must not. 0.85 separates those two populations; it is a heuristic,
 * not a guarantee, and the real safety net stays the confirm gate.
 */
export const FORGET_FILTER_THRESHOLD = 0.85;

/** A set of stored facts that are the same memory (see factKey). */
export interface FactGroup {
  /** Original content of the first fact in the group (display form). */
  content: string;
  /** Its factKey — the confirm gate's identity for this memory. */
  key: string;
  /** Every fact carrying this content; commit deletes them all. */
  ids: string[];
}

export type ResolutionResult =
  | { status: "match"; group: FactGroup }
  | { status: "ambiguous"; candidates: FactGroup[] }
  | { status: "none"; suggestions: string[] };

/**
 * What makes two stored facts the same one: their text, apart from case, spacing
 * and a full stop. Anything looser would fold "below -5" into "below 5".
 */
export function factKey(text: string): string {
  const plain = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/ ?([^\p{L}\p{M}\p{N} ]) ?/gu, "$1") // "22 °C" and "22°C"
    .trim();
  return plain.replace(/[.!]+$/u, "").trim() || plain;
}

/**
 * The words of a text, for comparing wording: lowercase, punctuation gone, runs
 * collapsed to single spaces. Combining marks stay (they are the vowels of many
 * scripts), and so does the minus of a negative number.
 */
export function normalizeFactContent(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, (run, at: number, whole: string) => {
      const minus = /[-−]$/.test(run) && (run.length > 1 || at === 0) && /^\p{N}/u.test(whole.slice(at + run.length));
      return minus ? " -" : " ";
    })
    .trim();
}

function tokenSet(normalized: string): Set<string> {
  return new Set(normalized.split(" ").filter((t) => t.length > 0));
}

/**
 * How alike two fact contents are, 0..1 — the same measure resolution uses.
 *
 * Used by post-turn extraction to drop anything that would re-teach a memory
 * the user just forgot (the extractor sees the "forget that X" transcript and
 * would happily learn X straight back, under a new id the delete can't reach).
 */
export function contentSimilarity(a: string, b: string): number {
  const normA = normalizeFactContent(a);
  const normB = normalizeFactContent(b);
  if (normA.length === 0 || normB.length === 0) return 0;
  if (normA === normB) return 1;
  return diceScore(tokenSet(normA), tokenSet(normB));
}

/** Tokens this short carry grammar, not meaning ("the", "is", "my", "a"). */
const FILLER_MAX_LEN = 3;

/**
 * Would storing `candidate` re-teach the memory `forgotten` that was just deleted?
 *
 * Similarity alone cannot answer this, which cost a live release: "User's test
 * canary word is honeybee" scores 0.857 against the forgotten "…is bumblebee",
 * and so does a reworded re-learn like "The user's canary word is bumblebee".
 * Same score, opposite right answers — so 2.4.16 filtered out the user's brand
 * new canary word and the replacement was silently lost.
 *
 * What actually separates them is WHICH words changed. A replacement drops a
 * meaningful word and puts another meaningful word in its place (bumblebee →
 * honeybee). A re-learn restates the same claim: it drops nothing meaningful
 * and adds at most filler.
 *
 * Length is a poor sign of meaning for names and colours, so a word that took
 * another one's place in the sentence counts as a swap too when one of them is a
 * name ("called Rex" → "called Zorro"), or when the user said both in this turn
 * ("not red, blue"). Without that evidence it is a rewording ("in" → "inside").
 */
export function looksLikeRelearn(candidate: string, forgotten: string, userMessage = ""): boolean {
  if (contentSimilarity(candidate, forgotten) < FORGET_FILTER_THRESHOLD) return false;
  const cand = tokenSet(normalizeFactContent(candidate));
  const gone = tokenSet(normalizeFactContent(forgotten));
  // Digits are ALWAYS meaningful, however short. Length alone said "21" and
  // "23" were filler, so "forget that I like the bedroom at 21 at night, make
  // it 23" deleted the old fact and silently dropped the new one — the same
  // failure 2.4.18 fixed for word values, still open for the value type this
  // product stores most: temperatures, times, thresholds, percentages.
  const meaningful = (t: string) => t.length > FILLER_MAX_LEN || /\d/.test(t);
  const dropped = [...gone].filter((t) => !cand.has(t) && meaningful(t));
  const added = [...cand].filter((t) => !gone.has(t) && meaningful(t));
  if (dropped.length > 0 && added.length > 0) return false; // swapped a value → replacement
  return !swapsWord(candidate, forgotten, userMessage);
}

/**
 * Did the user say again, in this message, what sets an earlier version of the
 * `forgotten` fact apart from it? "Yes, forget it. I like it at 20 again" goes
 * back to the 20 that 22 once replaced, though that version was deleted too.
 */
export function saysAgain(earlier: string, forgotten: string, userMessage: string): boolean {
  const now = tokenSet(normalizeFactContent(forgotten));
  const said = tokenSet(normalizeFactContent(userMessage));
  const different = [...tokenSet(normalizeFactContent(earlier))].filter((word) => !now.has(word));
  return different.length > 0 && different.every((word) => said.has(word));
}

/** Does one sentence have another word where the other has `x`, between the same neighbours? */
function swapsWord(a: string, b: string, userMessage: string): boolean {
  const names = new Set(
    [a, b].flatMap((text) => text.match(/(?<=\s\P{L}*)\p{Lu}\p{L}*/gu) ?? []).map((name) => name.toLowerCase())
  );
  const said = tokenSet(normalizeFactContent(userMessage));
  const [first, second] = [a, b].map((text) => normalizeFactContent(text).split(" "));
  const times = (word: string, list: string[]) => list.filter((other) => other === word).length;
  // "in" and "inside" are one word said two ways.
  const alike = (x: string, y: string) => x.startsWith(y) || y.startsWith(x);
  return first.some(
    (x, i) =>
      times(x, first) > times(x, second) &&
      second.some(
        (y, j) =>
          times(y, second) > times(y, first) &&
          first[i - 1] === second[j - 1] &&
          first[i + 1] === second[j + 1] &&
          (names.has(x) || names.has(y) || (said.has(x) && said.has(y) && !alike(x, y)))
      )
  );
}

/** Dice coefficient over token sets: 2·|A∩B| / (|A|+|B|). */
function diceScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const token of a) {
    if (b.has(token)) overlap++;
  }
  return (2 * overlap) / (a.size + b.size);
}

interface ScoredGroup extends FactGroup {
  score: number;
  exact: boolean;
  /** Newest createdAt in the group — deterministic tie-break, newest first. */
  newestCreatedAt: number;
}

/**
 * Resolve a forget query against ALL of a user's facts.
 *
 * Copies of one fact form one group (deleting "the" memory must delete every
 * duplicate, or the user sees it survive). Decision rules:
 *  - the same text → match, unconditionally (verbatim confirm calls must never
 *    be derailed into disambiguation by a near-duplicate)
 *  - the same words, in one group only → match
 *  - best ≥ MATCH_THRESHOLD with no runner-up ≥ threshold within AMBIGUITY_GAP → match
 *  - two or more ≥ threshold within the gap → ambiguous (top MAX_CANDIDATES)
 *  - best in [SUGGESTION_THRESHOLD, MATCH_THRESHOLD) → none, with suggestions
 *  - otherwise → none
 */
export function resolveForgetQuery(query: string, facts: Fact[]): ResolutionResult {
  const normalizedQuery = normalizeFactContent(query);
  if (normalizedQuery.length === 0 || facts.length === 0) {
    return { status: "none", suggestions: [] };
  }
  const queryTokens = tokenSet(normalizedQuery);

  const groups = new Map<string, ScoredGroup>();
  for (const fact of facts) {
    const normalized = normalizeFactContent(fact.content);
    if (normalized.length === 0) continue;
    const key = factKey(fact.content);
    const existing = groups.get(key);
    if (existing) {
      existing.ids.push(fact.id);
      existing.newestCreatedAt = Math.max(existing.newestCreatedAt, fact.createdAt.getTime());
    } else {
      const exact = normalized === normalizedQuery;
      groups.set(key, {
        content: fact.content,
        key,
        ids: [fact.id],
        score: exact ? 1 : diceScore(queryTokens, tokenSet(normalized)),
        exact,
        newestCreatedAt: fact.createdAt.getTime(),
      });
    }
  }

  const ranked = [...groups.values()].sort(
    (a, b) =>
      b.score - a.score ||
      b.newestCreatedAt - a.newestCreatedAt ||
      (a.ids[0] < b.ids[0] ? -1 : a.ids[0] > b.ids[0] ? 1 : 0)
  );
  if (ranked.length === 0) return { status: "none", suggestions: [] };

  const strip = ({ content, key, ids }: ScoredGroup): FactGroup => ({ content, key, ids });
  const best = ranked[0];

  const verbatim = groups.get(factKey(query));
  if (verbatim) return { status: "match", group: strip(verbatim) };
  // "Above 5" and "above >5" have the same words; then it is for the user to say.
  if (best.exact && !ranked[1]?.exact) return { status: "match", group: strip(best) };

  if (best.score >= MATCH_THRESHOLD) {
    const rivals = ranked
      .slice(1)
      .filter((g) => g.score >= MATCH_THRESHOLD && best.score - g.score < AMBIGUITY_GAP);
    if (rivals.length > 0) {
      return {
        status: "ambiguous",
        candidates: [best, ...rivals].slice(0, MAX_CANDIDATES).map(strip),
      };
    }
    return { status: "match", group: strip(best) };
  }

  return {
    status: "none",
    suggestions: ranked
      .filter((g) => g.score >= SUGGESTION_THRESHOLD)
      .slice(0, MAX_CANDIDATES)
      .map((g) => g.content),
  };
}
