/**
 * Choosing the facts that go into a prompt.
 *
 * Most homes have few enough that all of them fit. Past the limit the facts
 * sharing words with the message come first, rare words counting for more, and
 * the most recently confirmed ones fill the rest.
 */

import { normalizeFactContent } from "./fact-resolution.js";
import type { Fact } from "./types.js";

/** Words this short must match exactly; longer ones may differ in the ending. */
const MIN_STEM = 4;
/** How much of the longer word two forms of one word have in common. */
const STEM_SHARE = 0.7;

const tokensOf = (fact: Fact) => Math.ceil(fact.content.length / 4);

/** Scripts written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

function words(text: string): Set<string> {
  // Accents off, so "zeli" finds "želi".
  const plain = normalizeFactContent(text).normalize("NFD").replace(/(?<=\p{Script=Latin})\p{M}+/gu, "").normalize("NFC");
  return new Set(
    plain
      .split(" ")
      .flatMap((word) => (UNSPACED.test(word) ? [...segmenter.segment(word)].map((part) => part.segment) : word))
      .filter(Boolean)
  );
}

/** "spalnica" and "spalnici" are the same word; 1234 and 12345 are not the same number. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  let shared = 0;
  while (shared < a.length && a[shared] === b[shared]) shared++;
  return shared >= Math.max(MIN_STEM, STEM_SHARE * Math.max(a.length, b.length));
}

export function selectFacts(facts: Fact[], maxTokens: number, message: string): Fact[] {
  if (facts.reduce((sum, fact) => sum + tokensOf(fact), 0) <= maxTokens) return facts;

  const factWords = facts.map((fact) => [...words(fact.content)]);
  const score = facts.map(() => 0);
  for (const word of words(message)) {
    const hits = factWords.flatMap((own, i) => (own.some((w) => sameWord(w, word)) ? [i] : []));
    for (const i of hits) score[i] += Math.log(1 + facts.length / hits.length);
  }

  const best = facts
    .map((fact, i) => ({ fact, score: score[i] }))
    .sort((a, b) => b.score - a.score || b.fact.confirmedAt.getTime() - a.fact.confirmedAt.getTime());
  const chosen = new Set<Fact>();
  let left = maxTokens;
  for (const { fact } of best) {
    if (tokensOf(fact) > left) continue;
    chosen.add(fact);
    left -= tokensOf(fact);
  }
  // In stored order, so the same choice always gives the same prompt.
  return facts.filter((fact) => chosen.has(fact));
}
