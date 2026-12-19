import { describe, expect, it } from "vitest";
import { selectFacts } from "./fact-selection.js";
import type { Fact } from "./types.js";

let day = 0;
const fact = (content: string, confirmedDay = ++day): Fact => ({
  id: content,
  userId: "default",
  content,
  category: "preference",
  confidence: 0.8,
  createdAt: new Date(Date.UTC(2026, 0, confirmedDay)),
  confirmedAt: new Date(Date.UTC(2026, 0, confirmedDay)),
});
/** Filler that shares no word with the questions below. */
const filler = (n: number) => Array.from({ length: n }, (_, i) => fact(`Zzfiller${i} qqword${i} xxthing${i}`, 100 + i));
const picked = (facts: Fact[], message: string, tokens = 60) =>
  selectFacts(facts, tokens, message).map((f) => f.content);

describe("selectFacts", () => {
  it("returns everything, in order, when it fits", () => {
    const facts = [fact("Likes tea"), fact("Has a dog"), fact("Home at six")];
    expect(selectFacts(facts, 1000, "dog")).toEqual(facts);
  });

  it("stays within the limit", () => {
    const chosen = selectFacts(filler(100), 60, "hello");
    const tokens = chosen.reduce((sum, f) => sum + Math.ceil(f.content.length / 4), 0);
    expect(chosen.length).toBeGreaterThan(3);
    expect(tokens).toBeLessThanOrEqual(60);
  });

  it("prefers the facts the question is about over newer ones", () => {
    const facts = [fact("The dog is called Rex", 1), ...filler(50)];
    expect(picked(facts, "What is my dog called?")).toContain("The dog is called Rex");
  });

  it("fills the rest with the most recently confirmed facts", () => {
    const facts = filler(50);
    const chosen = picked(facts, "hello");
    expect(chosen).toContain(facts[49].content);
    expect(chosen).not.toContain(facts[0].content);
  });

  it("keeps stored order, so the same facts give the same prompt", () => {
    const facts = [fact("The dog is called Rex", 1), ...filler(50)];
    const chosen = picked(facts, "dog Rex");
    expect(chosen).toEqual(facts.map((f) => f.content).filter((c) => chosen.includes(c)));
  });

  it("ignores accents and Slovene endings", () => {
    const facts = [fact("V spalnici želi 20 stopinj", 1), ...filler(50)];
    expect(picked(facts, "Koliko naj bo spalnica topla?")).toContain("V spalnici želi 20 stopinj");
    expect(picked(facts, "kaj zeli ponoci")).toContain("V spalnici želi 20 stopinj");
  });

  it("gives a rare word more weight than a common one", () => {
    const common = Array.from({ length: 60 }, (_, i) => fact(`Light number zz${i} in house`, 100 + i));
    const facts = [fact("Light called Bertha is in the hallway", 1), ...common];
    // Every fact shares exactly one word with this: the rare one has to win.
    expect(picked(facts, "house Bertha", 30)).toContain("Light called Bertha is in the hallway");
  });

  it("finds words in languages written without spaces", () => {
    const facts = [fact("卧室的温度应保持在二十度", 1), fact("客厅的灯晚上应该调暗", 2), ...filler(50)];
    expect(picked(facts, "卧室的温度是多少？", 12)).toContain("卧室的温度应保持在二十度");
  });

  it("matches numbers exactly", () => {
    const facts = [fact("Alarm code hint 1234", 1), fact("Meter number 12345", 2), ...filler(50)];
    const chosen = picked(facts, "12345", 12);
    expect(chosen[0]).toBe("Meter number 12345");
  });

  it("skips a fact too long to fit instead of stopping at it", () => {
    const facts = [fact("dog ".repeat(200), 300), fact("The dog is called Rex", 1), ...filler(50)];
    expect(picked(facts, "dog")).toContain("The dog is called Rex");
  });
});
