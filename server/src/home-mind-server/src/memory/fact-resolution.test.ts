import { describe, it, expect } from "vitest";
import {
  factKey,
  normalizeFactContent,
  resolveForgetQuery,
  MATCH_THRESHOLD,
  SUGGESTION_THRESHOLD,
  FORGET_FILTER_THRESHOLD,
  contentSimilarity,
  looksLikeRelearn,
} from "./fact-resolution.js";
import type { Fact } from "./types.js";

function makeFact(id: string, content: string, createdAt = "2026-01-01T00:00:00Z"): Fact {
  return {
    id,
    userId: "user-1",
    content,
    category: "preference",
    confidence: 1,
    createdAt: new Date(createdAt),
    confirmedAt: new Date(createdAt),
  };
}

describe("normalizeFactContent", () => {
  it("lowercases, strips punctuation, collapses whitespace", () => {
    expect(normalizeFactContent("  User's  name is —  Alex!  ")).toBe("user s name is alex");
  });

  it("preserves Unicode letters and diacritics", () => {
    expect(normalizeFactContent("Otroška soba je Živina soba")).toBe("otroška soba je živina soba");
  });

  it("keeps numbers", () => {
    expect(normalizeFactContent("prefers 21°C at night")).toBe("prefers 21 c at night");
  });
});

describe("resolveForgetQuery", () => {
  const canaryWord = makeFact("f-word", "User's test canary word is bumblebee");
  const canaryColor = makeFact("f-color", "User's test canary color is purple");
  const temperature = makeFact("f-temp", "User prefers bedroom temperature at 20°C");

  it("matches on exact content", () => {
    const result = resolveForgetQuery("User's test canary word is bumblebee", [
      canaryWord,
      canaryColor,
      temperature,
    ]);
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.group.ids).toEqual(["f-word"]);
      expect(result.group.content).toBe("User's test canary word is bumblebee");
    }
  });

  it("matches despite case, punctuation, and whitespace differences", () => {
    const result = resolveForgetQuery("users  test CANARY word is bumblebee!!", [
      canaryWord,
      canaryColor,
    ]);
    // Not string-exact but token-identical → still resolves to the word fact alone.
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.group.ids).toEqual(["f-word"]);
  });

  it("exact equality wins outright even with a near-duplicate present", () => {
    const nearDupe = makeFact("f-dupe", "User's test canary word is a bumblebee");
    const result = resolveForgetQuery("User's test canary word is bumblebee", [
      canaryWord,
      nearDupe,
    ]);
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.group.ids).toEqual(["f-word"]);
  });

  it("matches a paraphrase above the threshold", () => {
    // "my name is Jure" vs stored "User's name is Jure": Dice = 2·3/(4+5) ≈ 0.67
    const name = makeFact("f-name", "User's name is Jure");
    const result = resolveForgetQuery("my name is Jure", [name, temperature]);
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.group.ids).toEqual(["f-name"]);
  });

  it("returns ambiguous when two facts score close and above threshold", () => {
    const bedroom = makeFact("f-bed", "User prefers the bedroom at 20 degrees");
    const bathroom = makeFact("f-bath", "User prefers the bathroom at 20 degrees");
    const result = resolveForgetQuery("user prefers at 20 degrees", [bedroom, bathroom]);
    expect(result.status).toBe("ambiguous");
    if (result.status === "ambiguous") {
      expect(result.candidates.map((c) => c.ids[0]).sort()).toEqual(["f-bath", "f-bed"]);
    }
  });

  it("matches when the best clearly outscores the runner-up", () => {
    const result = resolveForgetQuery("test canary word is bumblebee", [
      canaryWord,
      temperature,
    ]);
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.group.ids).toEqual(["f-word"]);
  });

  it("returns none with suggestions in the near-miss band", () => {
    // {forget, my, test, canary, thing} vs {user, s, test, canary, word, is, bumblebee}:
    // Dice = 2·2/(5+7) ≈ 0.33… so add one shared token to land in [0.35, 0.6)
    const result = resolveForgetQuery("my test canary word thing", [canaryWord, temperature]);
    expect(result.status).toBe("none");
    if (result.status === "none") {
      expect(result.suggestions).toContain("User's test canary word is bumblebee");
    }
  });

  it("returns none without suggestions when nothing comes close", () => {
    const result = resolveForgetQuery("the weather in Ljubljana", [canaryWord, temperature]);
    expect(result.status).toBe("none");
    if (result.status === "none") expect(result.suggestions).toEqual([]);
  });

  it("groups duplicate contents into one candidate carrying all ids", () => {
    const dupe1 = makeFact("f-1", "User's name is Jure");
    const dupe2 = makeFact("f-2", "user's name is jure  ");
    const result = resolveForgetQuery("User's name is Jure", [dupe1, dupe2, temperature]);
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.group.ids.sort()).toEqual(["f-1", "f-2"]);
    }
  });

  it("orders ambiguous candidates deterministically (newest first on ties)", () => {
    const older = makeFact("f-old", "User prefers the bedroom at 20 degrees", "2026-01-01T00:00:00Z");
    const newer = makeFact("f-new", "User prefers the bathroom at 20 degrees", "2026-02-01T00:00:00Z");
    const result = resolveForgetQuery("user prefers at 20 degrees", [older, newer]);
    expect(result.status).toBe("ambiguous");
    if (result.status === "ambiguous") {
      expect(result.candidates.map((c) => c.ids[0])).toEqual(["f-new", "f-old"]);
    }
  });

  it("returns none for an empty query or empty fact list", () => {
    expect(resolveForgetQuery("", [canaryWord]).status).toBe("none");
    expect(resolveForgetQuery("anything", []).status).toBe("none");
    expect(resolveForgetQuery("  !?  ", [canaryWord]).status).toBe("none");
  });

  it("exports sane threshold constants", () => {
    expect(MATCH_THRESHOLD).toBeGreaterThan(SUGGESTION_THRESHOLD);
  });
});

describe("contentSimilarity (extraction filter)", () => {
  it("scores a verbatim re-learn at 1", () => {
    expect(contentSimilarity("User's name is Jure", "user s name is jure")).toBe(1);
  });

  it("puts a REPLACEMENT below the filter threshold — it must survive extraction", () => {
    // The issue #54 shape: same frame, different value. If this were filtered,
    // "forget I'm Jure, I'm HAL 9000 now" would forget the old name and never
    // learn the new one.
    const score = contentSimilarity("User's name is HAL 9000", "User's name is Jure");
    expect(score).toBeLessThan(FORGET_FILTER_THRESHOLD);
  });

  it("puts a REWORDED re-learn above the filter threshold — it must be dropped", () => {
    expect(
      contentSimilarity("The user's name is Jure", "User's name is Jure")
    ).toBeGreaterThanOrEqual(FORGET_FILTER_THRESHOLD);
    expect(
      contentSimilarity("The user's canary word is bumblebee", "User's test canary word is bumblebee")
    ).toBeGreaterThanOrEqual(FORGET_FILTER_THRESHOLD);
  });

  it("scores unrelated facts near zero", () => {
    expect(contentSimilarity("User prefers 20 degrees", "User's name is Jure")).toBeLessThan(0.3);
  });

  it("is symmetric and safe on empty input", () => {
    expect(contentSimilarity("a b c", "c b a")).toBe(contentSimilarity("c b a", "a b c"));
    expect(contentSimilarity("", "User's name is Jure")).toBe(0);
  });
});

describe("looksLikeRelearn (what the extraction filter actually asks)", () => {
  const CANARY = 'User\'s test canary word is "bumblebee"';

  it("does NOT flag a one-word value swap — the live 2.4.16 regression", () => {
    // Shipped bug: this scores 0.857, over the 0.85 threshold, so the user's
    // brand new canary word was dropped and the replacement silently lost.
    expect(looksLikeRelearn('User\'s test canary word is "honeybee"', CANARY)).toBe(false);
  });

  it("flags a reworded restatement that scores IDENTICALLY (0.857)", () => {
    // Same similarity as the case above — which is why similarity alone can
    // never separate them, and why the token-change rule exists.
    expect(looksLikeRelearn("The user's canary word is bumblebee", CANARY)).toBe(true);
  });

  it("flags a verbatim re-learn", () => {
    expect(looksLikeRelearn(CANARY, CANARY)).toBe(true);
  });

  it("does NOT flag a multi-token replacement (the name case)", () => {
    expect(looksLikeRelearn("User's name is HAL 9000", "User's name is Jure")).toBe(false);
  });

  it("does NOT flag an unrelated fact", () => {
    expect(looksLikeRelearn("User prefers the bedroom at 20 degrees", CANARY)).toBe(false);
  });

  it("flags a restatement that only drops a word", () => {
    expect(looksLikeRelearn("User's canary word is bumblebee", CANARY)).toBe(true);
  });

  it("flags a restatement that still asserts the forgotten value", () => {
    expect(looksLikeRelearn('User\'s test canary word is "bumblebee" and "honeybee"', CANARY)).toBe(true);
  });
});

describe("looksLikeRelearn — numeric value swaps (2.4.19 review finding)", () => {
  // Length alone treated "21"/"23" as filler, so a temperature change looked
  // like the old fact returning and the replacement was dropped. These are the
  // value shapes Nives stores most: temperatures, times, thresholds, percents.
  const REPLACEMENTS: [string, string, string][] = [
    ["temperature", "User prefers the bedroom temperature at night to be 23", "User prefers the bedroom temperature at night to be 21"],
    ["time of day", "User usually goes to bed at 23 00 on weeknights", "User usually goes to bed at 22 00 on weeknights"],
    ["threshold", "User considers NOx above 150 ppm high for their home", "User considers NOx above 100 ppm high for their home"],
    ["percentage", "User likes the living room lights at 40 percent in the evening", "User likes the living room lights at 30 percent in the evening"],
  ];

  for (const [label, replacement, forgotten] of REPLACEMENTS) {
    it(`keeps a ${label} replacement`, () => {
      // Similarity is high enough to be filtered on score alone — that is the point.
      expect(contentSimilarity(replacement, forgotten)).toBeGreaterThanOrEqual(FORGET_FILTER_THRESHOLD);
      expect(looksLikeRelearn(replacement, forgotten)).toBe(false);
    });
  }

  it("still flags a reworded restatement carrying the SAME number", () => {
    expect(
      looksLikeRelearn(
        "The user prefers the bedroom temperature at night to be 21",
        "User prefers the bedroom temperature at night to be 21"
      )
    ).toBe(true);
  });

  it("still flags a restatement that merely drops a word", () => {
    expect(
      looksLikeRelearn(
        "User prefers the bedroom temperature to be 21",
        "User prefers the bedroom temperature at night to be 21"
      )
    ).toBe(true);
  });
});

describe("looksLikeRelearn — short values", () => {
  it.each([
    ["The user's dog is called Zorro", "The user's dog is called Rex"],
    ["The user's dog is called Rex", "The user's dog is called Zorro"],
    ["The user's older son is called Jan", "The user's older son is called Tim"],
    ["The user's dog Max sleeps in the hallway", "The user's dog Rex sleeps in the hallway"],
  ])("keeps the correction %j", (replacement, forgotten) => {
    expect(looksLikeRelearn(replacement, forgotten)).toBe(false);
  });

  // On, off and the colours look like grammar words; that the user said both tells them apart.
  it.each([
    ["User wants the desk lamp to be blue in the evening", "User wants the desk lamp to be red in the evening", "Forget the red desk lamp, make it blue"],
    ["The user prefers the porch lights to be off at night", "The user prefers the porch lights to be on at night", "I don't want the porch lights on at night any more, off please"],
    ["The user wants porch lights off at night on weekdays", "The user wants porch lights on at night on weekdays", "Forget porch lights on at night, I want them off"],
  ])("keeps the correction %j when the user said it", (replacement, forgotten, said) => {
    expect(looksLikeRelearn(replacement, forgotten, said)).toBe(false);
    expect(looksLikeRelearn(replacement, forgotten, "yes")).toBe(true);
  });

  it.each([
    ["The user prefers warm lights inside the bedroom", "The user prefers warm lights in the bedroom"],
    ["User prefers a bedroom temperature of 21 at night", "User prefers the bedroom temperature of 21 at night"],
    ["The user's old dog is called Rex", "User's old dog is called Rex"],
  ])("still drops the restatement %j", (candidate, forgotten) => {
    expect(looksLikeRelearn(candidate, forgotten, `Forget that ${candidate}`)).toBe(true);
  });
});

describe("looksLikeRelearn — a reworded forget request", () => {
  it("is not a correction because the user happened to say both words", () => {
    expect(
      looksLikeRelearn(
        "The user prefers warm lights inside the bedroom",
        "The user prefers warm lights in the bedroom",
        "Forget my warm lights inside the bedroom in the evenings"
      )
    ).toBe(true);
  });
});

describe("factKey", () => {
  it("ignores case, spacing, a full stop and how accents are encoded", () => {
    expect(factKey("  The dog is\ncalled Rex. ")).toBe(factKey("the dog is called REX"));
    expect(factKey("Likes 22 °C at home")).toBe(factKey("likes 22°C at home"));
    expect(factKey("\u017dan")).toBe(factKey("Z\u030can"));
  });

  it.each([
    ["Alarm below -5°C", "Alarm below 5°C"],
    ["Alarm at > 5", "Alarm at < 5"],
    ["Offset 2.1", "Offset 21"],
    ["नाम काला है", "नाम किला है"],
    ["Uses C++", "Uses C"],
  ])("keeps %j and %j apart", (a, b) => {
    expect(factKey(a)).not.toBe(factKey(b));
  });
});

describe("normalizeFactContent", () => {
  it("keeps a minus sign, not a hyphen or a range", () => {
    expect(normalizeFactContent("below -5 °C")).toBe("below -5 c");
    expect(normalizeFactContent("-5")).toBe("-5");
    expect(normalizeFactContent("21-23, semi-dark")).toBe("21 23 semi dark");
  });
});

describe("resolveForgetQuery — facts that differ only in signs", () => {
  const facts = ["Alarm at > 5 degrees", "Alarm at < 5 degrees"].map((content, i) => ({
    id: `s${i}`, userId: "u", content, category: "preference" as const, confidence: 1,
    createdAt: new Date(i), confirmedAt: new Date(i),
  }));
  it("takes the one that was quoted, and asks when the query fits both", () => {
    expect(resolveForgetQuery("alarm at < 5 degrees", facts)).toMatchObject({ status: "match", group: { ids: ["s1"] } });
    expect(resolveForgetQuery("alarm at 5 degrees", facts)).toMatchObject({ status: "ambiguous" });
  });
});
