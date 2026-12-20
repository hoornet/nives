import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  type Turn,
  markShown,
  recordPreview,
  isConfirmed,
  noteRequest,
  rearmConfirmation,
  clearConfirmation,
  describePending,
  previewNotes,
} from "./automation-confirmations.js";

const turn = (turnId: string, rest: Partial<Turn> = {}): Turn => ({ turnId, ...rest });

/** A preview in a turn whose answer the user got to see. */
function previewed(...args: Parameters<typeof recordPreview>): void {
  recordPreview(...args);
  markShown(args[3].turnId);
}

describe("automation confirmations", () => {
  const conv = "conv-1";
  const create = (over: Record<string, unknown> = {}) => ({
    alias: "X",
    trigger: { platform: "time", at: "12:00:00" },
    action: { service: "notify.foo" },
    ...over,
  });

  beforeEach(() => clearConfirmation(conv));

  it("confirms a create in a LATER turn after a recorded preview", () => {
    previewed(conv, "create_automation", create(), turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-2"))).toBe(true);
  });

  it("does NOT confirm in the same turn the preview was recorded", () => {
    previewed(conv, "create_automation", create(), turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-1"))).toBe(false);
  });

  it("does not take a preview nobody was shown for a yes", () => {
    recordPreview(conv, "create_automation", create(), turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-2"))).toBe(false);
    markShown("turn-1");
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-2"))).toBe(true);
  });

  const sent = (turnId: string, message: string, previous?: Turn["previous"], answered = true) => {
    noteRequest(conv, turn(turnId, { message, previous }));
    const confirmed = isConfirmed(conv, "create_automation", create(), turn(turnId, { message, previous }));
    // Twice: a model may call the tool again in the same turn.
    for (let call = 0; call < 2 && !confirmed; call++) recordPreview(conv, "create_automation", create(), turn(turnId, { message, previous }));
    if (answered) markShown(turnId);
    return confirmed;
  };

  it("never takes the request that opened the conversation for a yes", () => {
    for (const ask of ["Please do that thing now", "Pozabi moje ime", "🗑️", "Vergiss meine Straße", "Forget Caf\u00e9 Central now"]) {
      expect(sent("turn-1", ask)).toBe(false);
      expect(sent("turn-2", ask.normalize("NFD").toUpperCase(), "question")).toBe(false);
      expect(sent("turn-3", ask + "!", "question")).toBe(false);
      expect(sent("turn-4", "ja", "question")).toBe(true);
    }
    for (const trash of ["\u{1F5D1}\uFE0F", "\u{1F5D1}"]) {
      expect(sent(`turn-${trash}`, trash)).toBe(false);
    }
  });

  it("remembers what opened the conversation until the user was asked", () => {
    for (const between of [" ", "What happened?"]) {
      const ask = `Please forget it now ${between}`;
      expect(sent("turn-1", ask, undefined, false)).toBe(false);
      expect(sent("turn-2", between, "statement")).toBe(false);
      expect(sent("turn-3", ask, "question")).toBe(false);
      expect(sent("turn-4", "yes", "question")).toBe(true);
    }
  });

  it("keeps a later request in mind when an empty message comes in between", () => {
    const ask = "Please forget it now";
    expect(sent("turn-1", ask, "statement", false)).toBe(false);
    expect(sent("turn-2", " ", "statement")).toBe(false);
    expect(sent("turn-3", ask, "question")).toBe(false);
    expect(sent("turn-4", ask, "question")).toBe(true);
  });

  it("asks twice again once the request has been carried out", () => {
    const ask = "Please forget it now";
    for (const round of ["a", "b"]) {
      expect(sent(`${round}-1`, ask, "statement")).toBe(false);
      expect(sent(`${round}-2`, ask, "question")).toBe(false);
      expect(sent(`${round}-3`, "yes", "question")).toBe(true);
    }
  });

  it("keeps the request in mind while the user goes on about it", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const ask = "Please forget it now";
      for (const [turnId, message] of [["turn-1", ask], ["turn-2", "Which one?"], ["turn-3", ask]] as const) {
        expect(sent(turnId, message, turnId === "turn-1" ? undefined : "statement", turnId !== "turn-1")).toBe(false);
        vi.setSystemTime(Date.now() + 10 * 60 * 1000);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("knows a request that led to a question before it led to a preview", () => {
    for (const [ask, previous] of [["Please forget the dog's name", undefined], ["Please forget the other name", "statement"]] as const) {
      noteRequest(conv, turn("turn-1", { message: ask, previous }));
      expect(sent("turn-2", "Fido", "question")).toBe(false);
      expect(sent("turn-3", ask, "question")).toBe(false);
      expect(sent("turn-4", ask, "question")).toBe(previous !== undefined);
      clearConfirmation(conv);
    }
  });

  it("lets the same words agree to one thing after another", () => {
    const yes = "yes please do it";
    expect(sent("turn-1", "Please forget it now", "statement")).toBe(false);
    expect(sent("turn-2", yes, "question")).toBe(true);
    // The same turn goes on to preview the next thing.
    recordPreview(conv, "delete_automation", { entity_id: "automation.other" }, turn("turn-2", { message: yes, previous: "question" }));
    markShown("turn-2");
    expect(isConfirmed(conv, "delete_automation", { entity_id: "automation.other" }, turn("turn-3", { message: yes, previous: "question" }))).toBe(true);
  });

  it("keeps the requests of one preview apart when two end in silence", () => {
    const ask = "Please forget my Dublin address";
    recordPreview(conv, "delete_automation", { entity_id: "automation.other" }, turn("turn-1", { message: "Forget my Paris address" }));
    expect(sent("turn-2", ask, "statement", false)).toBe(false);
    expect(sent("turn-3", " ", "statement")).toBe(false);
    expect(sent("turn-4", ask, "question")).toBe(false);
  });

  it("does not count a question about another automation", () => {
    const ask = "Please set up my automations";
    const said = (turnId: string) => turn(turnId, { message: ask, previous: "statement" });
    recordPreview(conv, "create_automation", { alias: "Cooling on above 24" }, said("turn-1"));
    markShown("turn-1");
    for (const [turnId, confirmed] of [["turn-2", false], ["turn-3", false], ["turn-4", true]] as const) {
      const input = { alias: "Window reminder" };
      expect(isConfirmed(conv, "create_automation", input, said(turnId))).toBe(confirmed);
      if (!confirmed) recordPreview(conv, "create_automation", input, said(turnId));
      markShown(turnId);
    }
  });

  it("takes the same yes twice when the first one answered a question", () => {
    expect(sent("turn-1", "yes", "question")).toBe(false);
    expect(sent("turn-2", "Yes.", "question")).toBe(true);
  });

  it("asks once more, not forever, when the first yes was hard to tell from a request", () => {
    for (const [yes, previous] of [["yes", "statement"], ["yes please do it", "question"], ["yes please do it", "statement"]] as const) {
      expect(sent("turn-1", yes, previous)).toBe(false);
      expect(sent("turn-2", yes, "question")).toBe(false);
      expect(sent("turn-3", yes, "question")).toBe(true);
    }
  });

  it("takes nothing said for no answer", () => {
    previewed(conv, "create_automation", create(), turn("turn-1", { message: "Forget it" }));
    for (const nothing of [" ", "...", "\u200b"]) expect(sent("turn-2", nothing, "question")).toBe(false);
    // Nor does it wipe out what was asked.
    expect(sent("turn-3", "Forget it", "question")).toBe(false);
    expect(sent("turn-4", "yes", "question")).toBe(true);
  });

  it("keeps the question when a request from before it ends later", () => {
    const arrived = performance.now() - 1;
    previewed(conv, "create_automation", create(), turn("turn-2"));
    recordPreview(conv, "create_automation", create(), turn("turn-1", { arrived }));
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-3", { message: "yes" }))).toBe(true);
  });

  it("takes a message that came in before the preview was shown for no answer", () => {
    const arrived = performance.now();
    previewed(conv, "create_automation", create(), turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-2", { arrived: arrived - 1 }))).toBe(false);
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-3", { arrived: performance.now() + 1 }))).toBe(true);
  });


  it("does not take the same request for a yes when the model gives the automation another name", () => {
    const ask = { message: "turn the porch light on at sunset" };
    const named = (alias: string) => [conv, "create_automation", create({ alias })] as const;
    previewed(...named("Porch light at sunset"), turn("turn-1", ask));
    expect(isConfirmed(...named("Sunset porch light"), turn("turn-2", ask))).toBe(false);
    previewed(...named("Sunset porch light"), turn("turn-2", ask));
    expect(isConfirmed(...named("Sunset porch light"), turn("turn-3", { message: "yes" }))).toBe(true);
    // One automation, one yes: the earlier name is no second confirmation.
    expect(isConfirmed(...named("Sunset porch light"), turn("turn-4", { message: "yes" }))).toBe(false);
  });

  it("does not take a similar name nobody was shown for a yes", () => {
    recordPreview(conv, "create_automation", create({ alias: "Porch light at sunset" }), turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", create({ alias: "Sunset porch light" }), turn("turn-2"))).toBe(false);
  });

  it("does NOT confirm without a prior preview", () => {
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-2"))).toBe(false);
  });

  it("confirms a create even when the payload was reformatted (payload not compared)", () => {
    // Preview with action as an array; confirm with a wildly different shape.
    previewed(conv, "create_automation", { alias: "X", trigger: [{ platform: "time", at: "12:00:00" }], action: [{ service: "notify.foo" }] }, turn("turn-1"));
    const reformatted = {
      alias: "Nives: X",
      action: { service: "foo", domain: "notify", service_data: { message: "hi" } },
      trigger: { at: "12:00:00", platform: "time" },
    };
    expect(isConfirmed(conv, "create_automation", reformatted, turn("turn-2"))).toBe(true);
  });

  it("is single-use — confirming consumes the preview", () => {
    previewed(conv, "create_automation", create(), turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-2"))).toBe(true);
    expect(isConfirmed(conv, "create_automation", create(), turn("turn-3"))).toBe(false);
  });

  it("does NOT confirm a create for a DIFFERENT automation than the one previewed", () => {
    // Regression: create had no identity key, so any create in a later turn
    // confirmed any earlier create preview. "Porch light at sunset?" → preview →
    // "no, forget it, turn the heating off at 11pm instead" used to commit the
    // heating automation without ever asking.
    previewed(conv, "create_automation", create({ alias: "Porch light at sunset" }), turn("turn-1"));
    expect(
      isConfirmed(conv, "create_automation", create({ alias: "Heating off at 11pm" }), turn("turn-2"))
    ).toBe(false);
  });

  it("confirms a create whose alias only differs by the auto prefix or casing", () => {
    previewed(conv, "create_automation", create({ alias: "Porch light at sunset" }), turn("turn-1"));
    expect(
      isConfirmed(conv, "create_automation", create({ alias: "Nives: porch light at sunset" }), turn("turn-2"))
    ).toBe(true);
  });

  it("does not confirm across different tools", () => {
    previewed(conv, "create_automation", create(), turn("turn-1"));
    expect(isConfirmed(conv, "delete_automation", { entity_id: "automation.x" }, turn("turn-2"))).toBe(false);
  });

  it("scopes delete/update by entity_id — a different target does NOT confirm", () => {
    previewed(conv, "delete_automation", { entity_id: "automation.x" }, turn("turn-1"));
    expect(isConfirmed(conv, "delete_automation", { entity_id: "automation.y" }, turn("turn-2"))).toBe(false);
    expect(isConfirmed(conv, "delete_automation", { entity_id: "automation.x" }, turn("turn-2"))).toBe(true);
  });

  it("describePending summarizes create/update/delete", () => {
    expect(
      describePending("create_automation", { alias: "A", trigger: {}, action: {} })
    ).toMatchObject({ action: "create automation", alias: "A" });
    expect(describePending("update_automation", { entity_id: "automation.x", mode: "restart" })).toMatchObject({
      action: "update automation",
      entity_id: "automation.x",
      changes: { mode: "restart" },
    });
    expect(describePending("delete_automation", { entity_id: "automation.x" })).toMatchObject({
      action: "delete automation",
      entity_id: "automation.x",
    });
  });
});

describe("preview notes — surfacing what the payload does NOT do", () => {
  // Reproduces the real session that motivated this: the user asked for cooling
  // "when I'm at home", between 20:00 and 22:00, switching off again at 20C.
  // What got built was a bare 20:00 trigger with one numeric_state condition,
  // and the model described a 20:00-22:00 check that was never written.
  const bedroomAsBuilt = {
    alias: "Bedroom cooling at 20:00 if over 22C",
    trigger: { platform: "time", at: "20:00:00" },
    condition: { condition: "numeric_state", entity_id: "sensor.temperatura_2", above: 22 },
    action: { service: "climate.set_temperature" },
  };

  it("warns that a time-only trigger checks the value once and never again", () => {
    const notes = previewNotes(bedroomAsBuilt);
    expect(notes.some((n) => /checked once/i.test(n))).toBe(true);
    expect(notes.some((n) => /numeric_state trigger has to be added/i.test(n))).toBe(true);
  });

  it("warns loudly when there are no conditions at all", () => {
    const notes = previewNotes({ ...bedroomAsBuilt, condition: undefined });
    expect(notes.some((n) => /NO conditions/.test(n))).toBe(true);
    expect(notes.some((n) => /who is home/i.test(n))).toBe(true);
  });

  it("stays quiet when the automation genuinely covers the window", () => {
    const notes = previewNotes({
      alias: "Bedroom cooling 20:00-22:00",
      trigger: [
        { trigger: "time", at: "20:00:00" },
        { trigger: "numeric_state", entity_id: "sensor.temperatura_2", above: 22 },
      ],
      condition: [
        { condition: "time", after: "20:00:00", before: "22:00:00" },
        { condition: "state", entity_id: "person.jure", state: "home" },
        { condition: "numeric_state", entity_id: "sensor.temperatura_2", above: 22 },
      ],
      action: { service: "climate.set_temperature" },
    });
    expect(notes).toEqual([]);
  });

  it("reads both the legacy platform: key and the current trigger: key", () => {
    const legacy = previewNotes(bedroomAsBuilt);
    const current = previewNotes({
      ...bedroomAsBuilt,
      trigger: { trigger: "time", at: "20:00:00" },
    });
    expect(current).toEqual(legacy);
  });

  it("does not warn about a time trigger when no numeric check is involved", () => {
    expect(
      previewNotes({
        alias: "Porch light",
        trigger: { platform: "time", at: "20:00:00" },
        condition: { condition: "state", entity_id: "person.jure", state: "home" },
        action: { service: "light.turn_on" },
      })
    ).toEqual([]);
  });

  it("makes an absent condition explicit in the preview rather than omitting the key", () => {
    const preview = describePending("create_automation", {
      alias: "X",
      trigger: { platform: "time", at: "12:00:00" },
      action: { service: "light.turn_on" },
    });
    expect(preview.condition).toBe("(none — runs unconditionally)");
    expect((preview.notes as string[]).length).toBeGreaterThan(0);
  });

  it("carries the notes through describePending for the real failing payload", () => {
    const preview = describePending("create_automation", bedroomAsBuilt);
    expect((preview.notes as string[]).some((n) => /checked once/i.test(n))).toBe(true);
  });
});

describe("several pending previews at once (an on/off pair)", () => {
  const conv = "conv-pair";
  const on = {
    alias: "Bedroom cooling at 20:00-22:00 if over 22C",
    trigger: { platform: "numeric_state", entity_id: "sensor.temperatura_2", above: 22 },
    action: { service: "climate.set_temperature" },
  };
  const off = {
    alias: "Bedroom cooling stop when 20C",
    trigger: { platform: "numeric_state", entity_id: "sensor.temperatura_2", below: 20 },
    action: { service: "climate.turn_off" },
  };

  beforeEach(() => clearConfirmation(conv));

  it("confirms BOTH halves after one yes — the loop that created nothing", () => {
    // Live failure: "on above 22, off below 20" previewed both in one turn, then
    // looped forever. A single slot per conversation meant the second preview
    // overwrote the first, so each create found the OTHER automation pending,
    // mismatched, and re-previewed — five rounds of "shall I create these?" and
    // an empty automations.yaml.
    previewed(conv, "create_automation", on, turn("turn-1"));
    previewed(conv, "create_automation", off, turn("turn-1"));

    expect(isConfirmed(conv, "create_automation", on, turn("turn-2"))).toBe(true);
    expect(isConfirmed(conv, "create_automation", off, turn("turn-2"))).toBe(true);
  });

  it("still refuses to confirm in the same turn the preview was recorded", () => {
    previewed(conv, "create_automation", on, turn("turn-1"));
    previewed(conv, "create_automation", off, turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", on, turn("turn-1"))).toBe(false);
    expect(isConfirmed(conv, "create_automation", off, turn("turn-1"))).toBe(false);
  });

  it("each half is single-use", () => {
    previewed(conv, "create_automation", on, turn("turn-1"));
    expect(isConfirmed(conv, "create_automation", on, turn("turn-2"))).toBe(true);
    expect(isConfirmed(conv, "create_automation", on, turn("turn-3"))).toBe(false);
  });

  it("a third, unrelated automation is still not confirmed by either", () => {
    previewed(conv, "create_automation", on, turn("turn-1"));
    previewed(conv, "create_automation", off, turn("turn-1"));
    expect(
      isConfirmed(conv, "create_automation", { ...on, alias: "Something else entirely" }, turn("turn-2"))
    ).toBe(false);
  });

  it("clearConfirmation drops every pending preview for the conversation", () => {
    previewed(conv, "create_automation", on, turn("turn-1"));
    previewed(conv, "create_automation", off, turn("turn-1"));
    clearConfirmation(conv);
    expect(isConfirmed(conv, "create_automation", on, turn("turn-2"))).toBe(false);
    expect(isConfirmed(conv, "create_automation", off, turn("turn-2"))).toBe(false);
  });

  it("does not leak across conversations", () => {
    previewed(conv, "create_automation", on, turn("turn-1"));
    expect(isConfirmed("other-conv", "create_automation", on, turn("turn-2"))).toBe(false);
    expect(isConfirmed(conv, "create_automation", on, turn("turn-2"))).toBe(true);
  });
});

describe("update previews and condition wipes", () => {
  it("warns when an update explicitly strips all conditions", () => {
    const preview = describePending("update_automation", {
      entity_id: "automation.bedroom_cooling",
      condition: [],
    });
    expect((preview.notes as string[]).some((n) => /REMOVES ALL conditions/.test(n))).toBe(true);
  });

  it("does NOT give the wipe warning when an update simply leaves conditions untouched", () => {
    const preview = describePending("update_automation", {
      entity_id: "automation.bedroom_cooling",
      mode: "restart",
    });
    // The untouched-fields enumeration still applies; the WIPE warning must not.
    expect((preview.notes as string[]).some((n) => /REMOVES ALL conditions/.test(n))).toBe(false);
  });
});

describe("mixed-trigger note and untouched-fields enumeration (2026-07-27 live gaps)", () => {
  it("warns when a time trigger sits next to a numeric trigger with no numeric condition", () => {
    // The as-built bedroom on-rule: at 20:00 sharp the AC switched on
    // regardless of temperature, because the >22 threshold was only a trigger.
    const notes = previewNotes({
      alias: "Bedroom cooling at 20:00-22:00 if over 22C",
      trigger: [
        { platform: "numeric_state", entity_id: "sensor.temperatura_2", above: 22 },
        { platform: "time", at: "20:00:00" },
      ],
      condition: [
        { condition: "state", entity_id: "person.jure", state: "home" },
        { condition: "time", after: "20:00:00", before: "22:00:00" },
      ],
      action: { service: "climate.set_temperature" },
    });
    expect(notes.some((n) => /REGARDLESS of the value/.test(n))).toBe(true);
  });

  it("stays quiet when the threshold is also a condition", () => {
    const notes = previewNotes({
      alias: "Bedroom cooling",
      trigger: [
        { platform: "numeric_state", entity_id: "sensor.temperatura_2", above: 22 },
        { platform: "time", at: "20:00:00" },
      ],
      condition: [
        { condition: "numeric_state", entity_id: "sensor.temperatura_2", above: 22 },
        { condition: "state", entity_id: "person.jure", state: "home" },
      ],
      action: { service: "climate.set_temperature" },
    });
    expect(notes.some((n) => /REGARDLESS of the value/.test(n))).toBe(false);
  });

  it("update preview names the untouched fields", () => {
    // The live no-op: asked to lift a time window, the model only ever sent
    // trigger — and narrated the condition change as done.
    const preview = describePending("update_automation", {
      entity_id: "automation.nives_bedroom_cooling_stop_when_20c",
      trigger: [{ platform: "numeric_state", entity_id: "sensor.temperatura_2", below: 20 }],
    });
    const note = (preview.notes as string[]).find((n) => /changes ONLY/.test(n));
    expect(note).toContain("changes ONLY: trigger");
    expect(note).toContain("condition");
    expect(note).toContain("action");
  });

  it("update touching every field gets no untouched-fields note", () => {
    const preview = describePending("update_automation", {
      entity_id: "automation.x",
      alias: "A",
      trigger: {},
      condition: [{ condition: "state" }],
      action: {},
      mode: "single",
    });
    expect((preview.notes as string[]).some((n) => /changes ONLY/.test(n))).toBe(false);
  });
});

describe("identityOverride (content-identity gating for forget_memory)", () => {
  const conv = "conv-forget";
  const other = "conv-other";

  beforeEach(() => {
    clearConfirmation(conv);
    clearConfirmation(other);
  });

  it("confirms in a later turn when the same override was previewed", () => {
    previewed(conv, "forget_memory", { query: "my name is jure" }, turn("turn-1"), "User's name is Jure");
    // Confirm call has a REWORDED query — only the memory matters,
    // and a copy that differs in case or a full stop is the same one.
    expect(
      isConfirmed(conv, "forget_memory", { query: "User's name is Jure" }, turn("turn-2"), "user's name is Jure.")
    ).toBe(true);
  });

  it("does NOT confirm with a different override identity", () => {
    previewed(conv, "forget_memory", { query: "a" }, turn("turn-1"), "user s name is jure");
    expect(isConfirmed(conv, "forget_memory", { query: "a" }, turn("turn-2"), "user prefers 21 c")).toBe(false);
  });

  it("keeps two overridden previews in DISTINCT slots (the empty-identity collapse regression)", () => {
    // Without an override, unknown tools all key to identity "" — two pending
    // forgets would overwrite each other and re-preview forever (the create-side
    // infinite-loop bug). With overrides, both must be independently confirmable.
    previewed(conv, "forget_memory", { query: "a" }, turn("turn-1"), "fact one");
    previewed(conv, "forget_memory", { query: "b" }, turn("turn-1"), "fact two");
    expect(isConfirmed(conv, "forget_memory", { query: "a" }, turn("turn-2"), "fact one")).toBe(true);
    expect(isConfirmed(conv, "forget_memory", { query: "b" }, turn("turn-2"), "fact two")).toBe(true);
  });

  it("does not cross-confirm with automation slots in the same conversation", () => {
    previewed(conv, "create_automation", { alias: "X", trigger: {}, action: {} }, turn("turn-1"));
    previewed(conv, "forget_memory", { query: "q" }, turn("turn-1"), "fact one");
    // Confirming the forget consumes only the forget slot…
    expect(isConfirmed(conv, "forget_memory", { query: "q" }, turn("turn-2"), "fact one")).toBe(true);
    // …and the automation slot is still there and confirmable.
    expect(isConfirmed(conv, "create_automation", { alias: "X" }, turn("turn-2"))).toBe(true);
  });

  it("same override in a DIFFERENT conversation does not confirm", () => {
    previewed(conv, "forget_memory", { query: "q" }, turn("turn-1"), "fact one");
    expect(isConfirmed(other, "forget_memory", { query: "q" }, turn("turn-2"), "fact one")).toBe(false);
  });

  it("does not confirm in the same turn the preview was recorded", () => {
    previewed(conv, "forget_memory", { query: "q" }, turn("turn-1"), "fact one");
    expect(isConfirmed(conv, "forget_memory", { query: "q" }, turn("turn-1"), "fact one")).toBe(false);
  });

  it("omitting the override preserves existing behavior for automation tools", () => {
    previewed(conv, "delete_automation", { entity_id: "automation.x" }, turn("turn-1"));
    expect(isConfirmed(conv, "delete_automation", { entity_id: "automation.x" }, turn("turn-2"))).toBe(true);
  });
});

describe("alias drift between preview and confirmation (2026-09-04 live loop)", () => {
  // The model previewed one alias and confirmed under another, three times in a
  // row, so the alias-keyed slot never matched and nothing was ever created.
  const conv = "conv-drift";
  const create = (alias: string) => ({
    alias,
    trigger: { platform: "time", at: "17:00:00" },
    action: { service: "notify.mobile_app_phone", data: { message: "close the window" } },
  });

  beforeEach(() => clearConfirmation(conv));

  it("confirms a create whose alias was reworded but is clearly the same automation", () => {
    previewed(conv, "create_automation", create("Close bedroom window for VOC test"), turn("t1"));
    expect(
      isConfirmed(conv, "create_automation", create("Reminder to close bedroom window for VOC test"), turn("t2"))
    ).toBe(true);
  });

  it("confirms across a second rewording too, and is still single-use", () => {
    previewed(conv, "create_automation", create("Close bedroom window for VOC test"), turn("t1"));
    expect(
      isConfirmed(conv, "create_automation", create("Close bedroom window for VOC spike test"), turn("t2"))
    ).toBe(true);
    expect(
      isConfirmed(conv, "create_automation", create("Close bedroom window for VOC spike test"), turn("t3"))
    ).toBe(false);
  });

  it("does NOT confirm in the same turn even when the alias is close", () => {
    previewed(conv, "create_automation", create("Close bedroom window for VOC test"), turn("t1"));
    expect(
      isConfirmed(conv, "create_automation", create("Reminder to close bedroom window for VOC test"), turn("t1"))
    ).toBe(false);
  });

  it("keeps an on/off pair apart: confirming one half does not consume the other", () => {
    previewed(conv, "create_automation", create("Cooling on above 24"), turn("t1"));
    previewed(conv, "create_automation", create("Cooling off below 20"), turn("t1"));
    expect(isConfirmed(conv, "create_automation", create("Cooling on above 24"), turn("t2"))).toBe(true);
    // The remaining slot is the OFF half; a reworded ON must not take it.
    expect(isConfirmed(conv, "create_automation", create("Turn cooling on above 24"), turn("t2"))).toBe(false);
    expect(isConfirmed(conv, "create_automation", create("Cooling off below 20"), turn("t2"))).toBe(true);
  });

  it("does NOT confirm an unrelated automation (the change-of-mind case that alias scoping exists for)", () => {
    previewed(conv, "create_automation", create("Sunset porch light"), turn("t1"));
    expect(isConfirmed(conv, "create_automation", create("Heating off at 11pm"), turn("t2"))).toBe(false);
  });

  it("prefers an exact alias match over a fuzzy one", () => {
    previewed(conv, "create_automation", create("Bedroom light on at sunset"), turn("t1"));
    previewed(conv, "create_automation", create("Bedroom light on at sunset for guests"), turn("t1"));
    expect(isConfirmed(conv, "create_automation", create("Bedroom light on at sunset for guests"), turn("t2"))).toBe(true);
    expect(isConfirmed(conv, "create_automation", create("Bedroom light on at sunset"), turn("t2"))).toBe(true);
  });
});

describe("a confirmed change that failed to apply keeps its confirmation", () => {
  const conv = "conv-rearm";
  const create = (alias: string) => ({
    alias,
    trigger: { platform: "time", at: "17:00:00" },
    action: { service: "notify.mobile_app_phone" },
  });

  beforeEach(() => clearConfirmation(conv));

  it("lets the corrected retry through in the SAME turn after a rearm", () => {
    previewed(conv, "create_automation", create("Window reminder"), turn("t1"));
    expect(isConfirmed(conv, "create_automation", create("Window reminder"), turn("t2"))).toBe(true);
    // ...Home Assistant rejects the payload...
    rearmConfirmation(conv, "create_automation", create("Window reminder"), 0);
    expect(isConfirmed(conv, "create_automation", create("Window reminder"), turn("t2"))).toBe(true);
    // Not for a message from before the yes.
    rearmConfirmation(conv, "create_automation", create("Window reminder"), 5);
    expect(isConfirmed(conv, "create_automation", create("Window reminder"), turn("t0", { arrived: 4 }))).toBe(false);
    expect(isConfirmed(conv, "create_automation", create("Window reminder"), turn("t2", { arrived: 5 }))).toBe(true);
    // and it is consumed again by that success
    expect(isConfirmed(conv, "create_automation", create("Window reminder"), turn("t3"))).toBe(false);
  });

  it("the rearmed slot also accepts a reworded alias", () => {
    previewed(conv, "create_automation", create("Window reminder"), turn("t1"));
    expect(isConfirmed(conv, "create_automation", create("Window reminder"), turn("t2"))).toBe(true);
    rearmConfirmation(conv, "create_automation", create("Window reminder"), 0);
    expect(isConfirmed(conv, "create_automation", create("Bedroom window reminder"), turn("t2"))).toBe(true);
  });
});
