import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleToolCall, extractAndStoreFacts, filterExtractedFacts, normalizeTimestamp, type ToolContext } from "./tool-handler.js";
import { clearConfirmation, markShown } from "./automation-confirmations.js";
import type { HomeAssistantClient } from "../ha/client.js";
import { notExposedMessage } from "../ha/exposure.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { IMemoryStore } from "../memory/interface.js";
import { SqliteMemoryStore } from "../memory/sqlite-store.js";
import type { IFactExtractor } from "./interface.js";
import type { ExtractedFact } from "../memory/types.js";

/** A new turn: the user has seen the answer to the one before. */
let previousTurn = "";
function nextTurn(turnId: string): string {
  if (turnId !== previousTurn) markShown(previousTurn);
  previousTurn = turnId;
  return turnId;
}

describe("handleToolCall", () => {
  let ha: HomeAssistantClient;

  beforeEach(() => {
    ha = {
      getState: vi.fn().mockResolvedValue({ state: "on" }),
      getEntities: vi.fn().mockResolvedValue([{ entity_id: "light.kitchen" }]),
      searchEntities: vi.fn().mockResolvedValue([{ entity_id: "light.bed" }]),
      callService: vi.fn().mockResolvedValue({ success: true }),
      callServiceAsAssistant: vi.fn().mockResolvedValue({ success: true }),
      getHistory: vi.fn().mockResolvedValue([{ state: "22" }]),
      createAutomation: vi.fn().mockResolvedValue({
        id: "1700000000000",
        alias: "Nives: Kitchen lights at 20:00",
        entity_id: "automation.kitchen_lights_at_20_00",
      }),
      listAutomations: vi.fn().mockResolvedValue([
        {
          entity_id: "automation.living_room_light_off_at_23_00",
          state: "on",
          attributes: {
            id: "1700000000000",
            friendly_name: "Nives: Living room light off at 23:00",
          },
        },
      ]),
      deleteAutomation: vi.fn().mockResolvedValue(undefined),
      updateAutomation: vi.fn().mockResolvedValue({
        id: "1700000000000",
        alias: "Nives: Living room light off at 22:00",
        entity_id: "automation.living_room_light_off_at_23_00",
      }),
      listServices: vi.fn().mockResolvedValue({
        notify: ["mobile_app_johns_iphone", "persistent_notification"],
      }),
      checkAutomationCreate: vi.fn().mockResolvedValue(undefined),
      checkAutomationUpdate: vi.fn().mockResolvedValue(undefined),
      getAutomationConfig: vi.fn().mockResolvedValue({ id: "1700000000000" }),
      readAutomation: vi.fn().mockResolvedValue({
        alias: "Nives: Living room light off at 23:00",
        mode: "single",
        trigger: [{ platform: "time", at: "23:00:00" }],
        condition: [],
        action: [{ service: "light.turn_off", target: { entity_id: "light.living_room" } }],
        hidden: [],
      }),
    } as unknown as HomeAssistantClient;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  /** Runs a gated tool the way a conversation does: the preview, then the user's yes. */
  let conversations = 0;
  const confirmed = async (tool: string, input: Record<string, unknown>) => {
    const conversationId = `conv-dispatch-${++conversations}`;
    await handleToolCall(ha, tool, input, { conversationId, turnId: nextTurn("preview") });
    return handleToolCall(ha, tool, input, { conversationId, turnId: nextTurn("yes") });
  };

  it("dispatches get_state to ha.getState", async () => {
    const result = await handleToolCall(ha, "get_state", {
      entity_id: "light.kitchen",
    });

    expect(ha.getState).toHaveBeenCalledWith("light.kitchen");
    expect(result).toEqual({ state: "on" });
  });

  it("hands the model no credentials or coordinates", async () => {
    vi.mocked(ha.getState).mockResolvedValueOnce({
      entity_id: "sensor.garden",
      state: "idle",
      attributes: { access_token: "abc", entity_picture: "/api/picture/garden?token=abc", friendly_name: "Garden" },
      last_changed: "",
      last_updated: "",
    });
    expect(await handleToolCall(ha, "get_state", { entity_id: "sensor.garden" })).toEqual({
      entity_id: "sensor.garden",
      state: "idle",
      attributes: { friendly_name: "Garden" },
      last_changed: "",
      last_updated: "",
    });
    const phone = { entity_id: "device_tracker.phone", state: "home", attributes: { latitude: 46, longitude: 14, friendly_name: "Phone" } };
    const shown = [{ entity_id: "device_tracker.phone", state: "home", attributes: { friendly_name: "Phone" } }];
    vi.mocked(ha.getEntities).mockResolvedValueOnce([phone] as never);
    expect(await handleToolCall(ha, "get_entities", {})).toEqual(shown);
    vi.mocked(ha.searchEntities).mockResolvedValueOnce([phone] as never);
    expect(await handleToolCall(ha, "search_entities", { query: "phone" })).toEqual(shown);
    vi.mocked(ha.callServiceAsAssistant).mockResolvedValueOnce({ changed_states: [phone], service_response: {} } as never);
    expect(await handleToolCall(ha, "call_service", { domain: "light", service: "turn_on", entity_id: "light.kitchen" })).toEqual({
      changed_states: shown,
      service_response: {},
    });
    vi.mocked(ha.getHistory).mockResolvedValueOnce([
      { entity_id: "sensor.van", state: "46.0512,14.5051", last_changed: "2026-01-01T08:00:00Z" },
      { entity_id: "sensor.van", state: "parked", last_changed: "2026-01-01T09:00:00Z" },
    ] as never);
    expect(await handleToolCall(ha, "get_history", { entity_id: "sensor.van" })).toEqual({
      entity_id: "sensor.van",
      kind: "raw",
      points: [{ last_changed: "2026-01-01T08:00:00Z" }, { state: "parked", last_changed: "2026-01-01T09:00:00Z" }],
    });
  });

  it("dispatches get_entities to ha.getEntities", async () => {
    const result = await handleToolCall(ha, "get_entities", {
      domain: "light",
    });

    expect(ha.getEntities).toHaveBeenCalledWith("light");
    expect(result).toEqual([{ entity_id: "light.kitchen" }]);
  });

  it("dispatches get_entities without domain", async () => {
    await handleToolCall(ha, "get_entities", {});

    expect(ha.getEntities).toHaveBeenCalledWith(undefined);
  });

  it("dispatches search_entities to ha.searchEntities", async () => {
    const result = await handleToolCall(ha, "search_entities", {
      query: "bedroom",
    });

    expect(ha.searchEntities).toHaveBeenCalledWith("bedroom");
    expect(result).toEqual([{ entity_id: "light.bed" }]);
  });

  it("dispatches call_service to ha.callServiceAsAssistant", async () => {
    const result = await handleToolCall(ha, "call_service", {
      domain: "light",
      service: "turn_on",
      entity_id: "light.kitchen",
      data: { brightness: 255 },
    });

    expect(ha.callServiceAsAssistant).toHaveBeenCalledWith("light", "turn_on", "light.kitchen", {
      brightness: 255,
    });
    expect(ha.callService).not.toHaveBeenCalled();
    expect(result).toEqual({ success: true });
  });

  it("dispatches get_history to ha.getHistory", async () => {
    const result = await handleToolCall(ha, "get_history", {
      entity_id: "sensor.temp",
      start_time: "2026-01-01T00:00:00Z",
      end_time: "2026-01-02T00:00:00Z",
    });

    expect(ha.getHistory).toHaveBeenCalledWith(
      "sensor.temp",
      "2026-01-01T00:00:00Z",
      "2026-01-02T00:00:00Z"
    );
    // A short history is summarized as raw points, keyed by entity so the model
    // is not told the id on every row.
    expect(result).toEqual({
      entity_id: "sensor.temp",
      kind: "raw",
      points: [{ state: "22", last_changed: undefined }],
    });
  });

  it("dispatches create_automation to ha.createAutomation with a Nives: prefix", async () => {
    const result = await confirmed("create_automation", {
      alias: "Kitchen lights at 20:00",
      trigger: { platform: "time", at: "20:00:00" },
      action: { service: "light.turn_on", target: { entity_id: "light.kitchen" } },
    });

    expect(ha.createAutomation).toHaveBeenCalledWith({
      alias: "Nives: Kitchen lights at 20:00",
      trigger: { platform: "time", at: "20:00:00" },
      condition: undefined,
      action: { service: "light.turn_on", target: { entity_id: "light.kitchen" } },
      mode: undefined,
    });
    expect(result).toMatchObject({
      success: true,
      entity_id: "automation.kitchen_lights_at_20_00",
      alias: "Nives: Kitchen lights at 20:00",
    });
  });

  it("parses automation fields sent as JSON text, leaving the model's input alone", async () => {
    const input = {
      alias: "Kitchen lights at 20:00",
      trigger: '[{"platform":"time","at":"20:00:00"}]',
      condition: "",
      action: '[{"service":"light.turn_on","target":{"entity_id":"light.kitchen"}}]',
    };
    const original = { ...input };

    await confirmed("create_automation", input);

    const call = (ha.createAutomation as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.trigger).toEqual([{ platform: "time", at: "20:00:00" }]);
    expect(call.condition).toBeUndefined();
    expect(call.action).toEqual([{ service: "light.turn_on", target: { entity_id: "light.kitchen" } }]);
    expect(input).toEqual(original);
  });

  it("parses automation fields sent as JSON text on update", async () => {
    await confirmed("update_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
      condition: '[{"condition":"state","entity_id":"person.alex","state":"home"}]',
    });

    const changes = (ha.updateAutomation as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(changes.condition).toEqual([{ condition: "state", entity_id: "person.alex", state: "home" }]);
  });

  it("refuses an automation field that is text but not JSON", async () => {
    const result = await handleToolCall(ha, "create_automation", {
      alias: "Kitchen lights at 20:00",
      trigger: "every day at 20:00",
      action: [{ service: "light.turn_on" }],
    });

    expect(result).toMatchObject({ error: expect.stringContaining("'trigger' must be a list") });
    expect(ha.createAutomation).not.toHaveBeenCalled();
  });

  it("does not double-prefix an alias that already starts with Nives:", async () => {
    await confirmed("create_automation", {
      alias: "Nives: Porch at sunset",
      trigger: { platform: "sun", event: "sunset" },
      action: { service: "light.turn_on", target: { entity_id: "light.porch" } },
    });

    const call = (ha.createAutomation as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.alias).toBe("Nives: Porch at sunset");
  });

  it("returns an error when create_automation is missing a trigger", async () => {
    const result = await handleToolCall(ha, "create_automation", {
      alias: "No trigger",
      action: { service: "light.turn_on" },
    });

    expect(ha.createAutomation).not.toHaveBeenCalled();
    expect(result).toEqual({ error: "create_automation requires a 'trigger'." });
  });

  it("returns an error when create_automation is missing an action", async () => {
    const result = await handleToolCall(ha, "create_automation", {
      alias: "No action",
      trigger: { platform: "time", at: "20:00:00" },
    });

    expect(ha.createAutomation).not.toHaveBeenCalled();
    expect(result).toEqual({ error: "create_automation requires an 'action'." });
  });

  it("wraps createAutomation failures in an error object", async () => {
    (ha.createAutomation as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("config editor not enabled")
    );

    const result = await confirmed("create_automation", {
      alias: "Boom",
      trigger: { platform: "time", at: "20:00:00" },
      action: { service: "light.turn_on", target: { entity_id: "light.kitchen" } },
    });

    expect(result).toMatchObject({ error: "config editor not enabled" });
  });

  it("dispatches list_automations and returns a slim list", async () => {
    const result = await handleToolCall(ha, "list_automations", {});

    expect(ha.listAutomations).toHaveBeenCalled();
    expect(result).toEqual([
      {
        entity_id: "automation.living_room_light_off_at_23_00",
        name: "Nives: Living room light off at 23:00",
        state: "on",
        id: "1700000000000",
      },
    ]);
  });

  it("dispatches get_automation: resolves entity_id to config id and reads it", async () => {
    const result = await handleToolCall(ha, "get_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
    });

    expect(ha.readAutomation).toHaveBeenCalledWith("1700000000000");
    expect(result).toEqual({
      entity_id: "automation.living_room_light_off_at_23_00",
      alias: "Nives: Living room light off at 23:00",
      mode: "single",
      trigger: [{ platform: "time", at: "23:00:00" }],
      condition: [],
      action: [{ service: "light.turn_off", target: { entity_id: "light.living_room" } }],
    });
  });

  it("get_automation says which fields it left out and what the user can do", async () => {
    vi.mocked(ha.readAutomation).mockResolvedValueOnce({
      alias: "Hallway",
      mode: "single",
      condition: [],
      action: [],
      hidden: ["trigger"],
    });

    const result = (await handleToolCall(ha, "get_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
    })) as Record<string, unknown>;

    expect(result.hidden).toEqual(["trigger"]);
    expect(result.note).toMatch(/can't read or replace/);
    expect(result).not.toHaveProperty("trigger");
  });

  it("get_automation says when a blueprint holds the automation", async () => {
    vi.mocked(ha.readAutomation).mockResolvedValueOnce({
      alias: "Motion light",
      mode: "single",
      blueprint: "homeassistant/motion_light.yaml",
      hidden: [],
    });

    const result = (await handleToolCall(ha, "get_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
    })) as Record<string, unknown>;

    expect(result.blueprint).toBe("homeassistant/motion_light.yaml");
    expect(result.note).toMatch(/built from a blueprint/);
  });

  it("get_automation needs no confirmation", async () => {
    const ctx: ToolContext = { conversationId: "conv-read", turnId: "turn-1" };
    const result = await handleToolCall(
      ha,
      "get_automation",
      { entity_id: "automation.living_room_light_off_at_23_00" },
      ctx
    );

    expect(result).toHaveProperty("alias");
    expect(result).not.toHaveProperty("confirmation_required");
  });

  it("get_automation reports a missing id, an unknown automation and a YAML one", async () => {
    await expect(handleToolCall(ha, "get_automation", {})).resolves.toEqual({
      error: "get_automation requires an 'entity_id'.",
    });
    await expect(
      handleToolCall(ha, "get_automation", { entity_id: "automation.nope" })
    ).resolves.toEqual({ error: 'No automation found with entity_id "automation.nope".' });

    vi.mocked(ha.listAutomations).mockResolvedValueOnce([
      { entity_id: "automation.from_yaml", state: "on", attributes: {} },
    ] as never);
    const result = (await handleToolCall(ha, "get_automation", {
      entity_id: "automation.from_yaml",
    })) as { error: string };
    expect(result.error).toMatch(/can't be read via the API/);
    expect(ha.readAutomation).not.toHaveBeenCalled();
  });

  it("dispatches delete_automation: resolves entity_id to config id and deletes", async () => {
    const result = await confirmed("delete_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
    });

    expect(ha.deleteAutomation).toHaveBeenCalledWith("1700000000000");
    expect(result).toMatchObject({
      success: true,
      entity_id: "automation.living_room_light_off_at_23_00",
      name: "Nives: Living room light off at 23:00",
    });
  });

  it("delete_automation requires an entity_id", async () => {
    const result = await handleToolCall(ha, "delete_automation", {});

    expect(ha.deleteAutomation).not.toHaveBeenCalled();
    expect(result).toEqual({ error: "delete_automation requires an 'entity_id' (text)." });
  });

  it("delete_automation errors when the automation is not found", async () => {
    const result = await handleToolCall(ha, "delete_automation", {
      entity_id: "automation.nonexistent",
    });

    expect(ha.deleteAutomation).not.toHaveBeenCalled();
    expect(result).toEqual({
      error: 'No automation found with entity_id "automation.nonexistent".',
    });
  });

  it("dispatches update_automation: resolves entity_id, passes only provided fields with Nives: prefix", async () => {
    const result = await confirmed("update_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
      alias: "Living room light off at 22:00",
      trigger: { platform: "time", at: "22:00:00" },
    });

    expect(ha.updateAutomation).toHaveBeenCalledWith("1700000000000", {
      alias: "Nives: Living room light off at 22:00",
      trigger: { platform: "time", at: "22:00:00" },
    });
    expect(result).toMatchObject({
      success: true,
      entity_id: "automation.living_room_light_off_at_23_00",
    });
  });

  it("checks an update against the automation's stored config before the preview", async () => {
    await handleToolCall(
      ha,
      "update_automation",
      {
        entity_id: "automation.living_room_light_off_at_23_00",
        trigger: { platform: "time", at: "22:00:00" },
      },
      { conversationId: "conv-check-update", turnId: "preview" }
    );

    expect(ha.getAutomationConfig).toHaveBeenCalledWith("1700000000000");
    expect(ha.checkAutomationUpdate).toHaveBeenCalledWith(
      { trigger: { platform: "time", at: "22:00:00" } },
      { id: "1700000000000" }
    );
    expect(ha.updateAutomation).not.toHaveBeenCalled();
  });

  it("checks a rename too, since a hidden automation may only be renamed", async () => {
    await confirmed("update_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
      alias: "Living room light off at 22:00",
    });

    expect(ha.checkAutomationUpdate).toHaveBeenCalledWith(
      { alias: "Nives: Living room light off at 22:00" },
      { id: "1700000000000" }
    );
    expect(ha.updateAutomation).toHaveBeenCalled();
  });

  it("refuses an update that reaches past the exposure list, without writing it", async () => {
    vi.mocked(ha.checkAutomationUpdate).mockRejectedValueOnce(
      new Error(notExposedMessage("lock.front_door"))
    );
    const result = await handleToolCall(ha, "update_automation", {
      entity_id: "automation.living_room_light_off_at_23_00",
      action: { service: "lock.unlock", target: { entity_id: "lock.front_door" } },
    });

    expect(result).toEqual({ error: notExposedMessage("lock.front_door") });
    expect(ha.updateAutomation).not.toHaveBeenCalled();
  });

  it("update_automation requires an entity_id", async () => {
    const result = await handleToolCall(ha, "update_automation", {
      alias: "Whatever",
    });

    expect(ha.updateAutomation).not.toHaveBeenCalled();
    expect(result).toEqual({ error: "update_automation requires an 'entity_id' (text)." });
  });

  it("update_automation errors when the automation is not found", async () => {
    const result = await handleToolCall(ha, "update_automation", {
      entity_id: "automation.nope",
    });

    expect(ha.updateAutomation).not.toHaveBeenCalled();
    expect(result).toEqual({
      error: 'No automation found with entity_id "automation.nope".',
    });
  });

  it("dispatches list_services to ha.listServices", async () => {
    const result = await handleToolCall(ha, "list_services", { domain: "notify" });

    expect(ha.listServices).toHaveBeenCalledWith("notify");
    expect(result).toEqual({
      notify: ["mobile_app_johns_iphone", "persistent_notification"],
    });
  });

  it("returns error for unknown tool", async () => {
    const result = await handleToolCall(ha, "nonexistent_tool", {});

    expect(result).toEqual({ error: "Unknown tool: nonexistent_tool" });
  });

  it("wraps exceptions in error object", async () => {
    (ha.getState as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Connection refused")
    );

    const result = await handleToolCall(ha, "get_state", {
      entity_id: "light.kitchen",
    });

    expect(result).toEqual({ error: "Connection refused" });
  });

  it("wraps non-Error exceptions in error object", async () => {
    (ha.getState as ReturnType<typeof vi.fn>).mockRejectedValue("string error");

    const result = await handleToolCall(ha, "get_state", {
      entity_id: "light.kitchen",
    });

    expect(result).toEqual({ error: "string error" });
  });

  it("hands the model the reason an unexposed entity was refused", async () => {
    // The client refuses before the request goes out; this is the contract that
    // the refusal reaches the model as words instead of failing the turn.
    (ha.getState as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(notExposedMessage("light.kitchen_table_1"))
    );

    const result = await handleToolCall(ha, "get_state", {
      entity_id: "light.kitchen_table_1",
    });

    expect(result).toEqual({ error: expect.stringContaining("not available to you") });
    expect(result).toEqual({ error: expect.stringContaining("Do not retry") });
  });

  it("hands a refused call_service back to the model the same way", async () => {
    (ha.callServiceAsAssistant as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error(notExposedMessage("lock.front_door"))
    );

    const result = await handleToolCall(ha, "call_service", {
      domain: "lock",
      service: "unlock",
      entity_id: "lock.front_door",
    });

    expect(result).toEqual({ error: notExposedMessage("lock.front_door") });
  });
});

describe("handleToolCall confirmation gate", () => {
  let ha: HomeAssistantClient;
  const CONV = "conv-gate";
  const ctx = (turnId: string) => ({ conversationId: CONV, turnId: nextTurn(turnId) });
  const createInput = () => ({
    alias: "Kitchen lights at 20:00",
    trigger: { platform: "time", at: "20:00:00" },
    action: { service: "light.turn_on", target: { entity_id: "light.kitchen" } },
  });

  beforeEach(() => {
    clearConfirmation(CONV);
    ha = {
      createAutomation: vi.fn().mockResolvedValue({
        id: "1",
        alias: "Nives: Kitchen lights at 20:00",
        entity_id: "automation.kitchen_lights_at_20_00",
      }),
      listAutomations: vi.fn().mockResolvedValue([
        { entity_id: "automation.x", state: "on", attributes: { id: "9", friendly_name: "Nives: X" } },
      ]),
      deleteAutomation: vi.fn().mockResolvedValue(undefined),
      readAutomation: vi.fn().mockResolvedValue({ alias: "Nives: X", mode: "single", hidden: [] }),
      getAutomationConfig: vi.fn().mockResolvedValue({ id: "9" }),
      updateAutomation: vi.fn().mockResolvedValue({ id: "9", alias: "Nives: Y", entity_id: "automation.x" }),
      checkAutomationCreate: vi.fn().mockResolvedValue(undefined),
      checkAutomationUpdate: vi.fn().mockResolvedValue(undefined),
    } as unknown as HomeAssistantClient;
  });

  afterEach(() => vi.clearAllMocks());

  it("first create call returns confirmation_required and does NOT create", async () => {
    const result = (await handleToolCall(ha, "create_automation", createInput(), ctx("turn-A"))) as {
      confirmation_required?: boolean;
    };
    expect(ha.createAutomation).not.toHaveBeenCalled();
    expect(result.confirmation_required).toBe(true);
  });

  it("re-calling the same args in the SAME turn still does not create", async () => {
    await handleToolCall(ha, "create_automation", createInput(), ctx("turn-A"));
    const second = (await handleToolCall(ha, "create_automation", createInput(), ctx("turn-A"))) as {
      confirmation_required?: boolean;
    };
    expect(ha.createAutomation).not.toHaveBeenCalled();
    expect(second.confirmation_required).toBe(true);
  });

  it("creates when the same args are re-called in a LATER turn", async () => {
    await handleToolCall(ha, "create_automation", createInput(), ctx("turn-A"));
    const second = (await handleToolCall(ha, "create_automation", createInput(), ctx("turn-B"))) as {
      success?: boolean;
    };
    expect(ha.createAutomation).toHaveBeenCalledTimes(1);
    expect(second.success).toBe(true);
  });

  it("previews again when the same request is sent once more", async () => {
    const message = "kitchen lights at eight every evening";
    await handleToolCall(ha, "create_automation", createInput(), { ...ctx("turn-A"), message });
    await handleToolCall(ha, "create_automation", createInput(), { ...ctx("turn-B"), message });
    expect(ha.createAutomation).not.toHaveBeenCalled();
    await handleToolCall(ha, "create_automation", createInput(), { ...ctx("turn-C"), message: "yes" });
    expect(ha.createAutomation).toHaveBeenCalledTimes(1);
  });

  it("takes a second yes for a yes when the first one answered the assistant", async () => {
    const yes = { message: "yes", previous: "question" as const };
    await handleToolCall(ha, "create_automation", createInput(), { ...ctx("turn-A"), ...yes });
    await handleToolCall(ha, "create_automation", createInput(), { ...ctx("turn-B"), ...yes });
    expect(ha.createAutomation).toHaveBeenCalledTimes(1);
  });

  it("replays the live 2026-09-04 loop: reworded aliases and a rejected payload, one yes each", async () => {
    // Preview under one alias.
    await handleToolCall(ha, "create_automation", createInput(), ctx("turn-A"));
    // "yes" → the model renames it. Must apply, not re-preview.
    const renamed = { ...createInput(), alias: "Reminder: kitchen lights at 20:00" };
    const second = (await handleToolCall(ha, "create_automation", renamed, ctx("turn-B"))) as {
      success?: boolean;
    };
    expect(second.success).toBe(true);
    expect(ha.createAutomation).toHaveBeenCalledTimes(1);
  });

  it("keeps the confirmation when Home Assistant rejects the confirmed payload, so the fixed retry applies", async () => {
    await handleToolCall(ha, "create_automation", createInput(), ctx("turn-A"));
    vi.mocked(ha.createAutomation).mockRejectedValueOnce(
      new Error("HA API error 400: Message malformed: Expected HH:MM, HH:MM:SS at 'at[0]'")
    );
    const bad = { ...createInput(), trigger: { platform: "time", at: "2026-09-05 20:00:00" } };
    const turnB = { ...ctx("turn-B"), arrived: performance.now() };
    const failed = (await handleToolCall(ha, "create_automation", bad, turnB)) as {
      error?: string;
      message?: string;
      confirmation_required?: boolean;
    };
    expect(failed.error).toMatch(/malformed/);
    expect(failed.message).toMatch(/still stands/);
    expect(failed.confirmation_required).toBeUndefined();

    // A request from before the yes may not use it.
    const older = { ...turnB, turnId: "turn-0", arrived: 0 };
    expect(await handleToolCall(ha, "create_automation", createInput(), older)).toMatchObject({ confirmation_required: true });

    // The corrected retry in the SAME turn goes straight through.
    const retry = (await handleToolCall(ha, "create_automation", createInput(), turnB)) as {
      success?: boolean;
      confirmation_required?: boolean;
    };
    expect(retry.confirmation_required).toBeUndefined();
    expect(retry.success).toBe(true);
    expect(ha.createAutomation).toHaveBeenCalledTimes(2);
  });

  it("does not take the request for a yes after its first try was refused", async () => {
    vi.mocked(ha.checkAutomationCreate).mockRejectedValueOnce(new Error(notExposedMessage("lock.front_door")));
    const opening = "Please automate the kitchen for me";
    const ask = (turnId: string, message: string, previous?: "question") =>
      handleToolCall(ha, "create_automation", createInput(), { ...ctx(turnId), message, previous });
    expect(await ask("turn-A", opening)).toHaveProperty("error");
    expect(await ask("turn-B", "Just the light", "question")).toMatchObject({ confirmation_required: true });
    expect(await ask("turn-C", opening, "question")).toMatchObject({ confirmation_required: true });
    expect(await ask("turn-D", "yes", "question")).toMatchObject({ success: true });
  });

  it("refuses an out-of-reach create at the preview, and leaves no confirmation behind", async () => {
    // The user must never be asked to approve a payload that is then refused,
    // and a refusal must not count as a yes: the corrected payload is previewed.
    vi.mocked(ha.checkAutomationCreate).mockRejectedValueOnce(
      new Error(notExposedMessage("lock.front_door"))
    );
    const unlock = {
      ...createInput(),
      action: { service: "lock.unlock", target: { entity_id: "lock.front_door" } },
    };
    const refused = (await handleToolCall(ha, "create_automation", unlock, ctx("turn-A"))) as {
      error?: string;
      message?: string;
      confirmation_required?: boolean;
    };
    expect(refused.error).toBe(notExposedMessage("lock.front_door"));
    expect(refused.message).toBeUndefined();
    expect(refused.confirmation_required).toBeUndefined();

    const fixed = (await handleToolCall(ha, "create_automation", createInput(), ctx("turn-B"))) as {
      confirmation_required?: boolean;
    };
    expect(fixed.confirmation_required).toBe(true);
    expect(ha.createAutomation).not.toHaveBeenCalled();
  });

  it("commits a REFORMATTED create on a later-turn re-call (payload shape is not compared)", async () => {
    await handleToolCall(ha, "create_automation", createInput(), ctx("turn-A"));
    // Same intent, different shape than the preview → must still commit (this is the v2.1.11 fix).
    const second = (await handleToolCall(
      ha,
      "create_automation",
      {
        alias: "Nives: Kitchen lights at 20:00",
        trigger: { at: "20:00:00", platform: "time" },
        action: { service: "light.turn_on", target: { entity_id: "light.kitchen" } },
      },
      ctx("turn-B")
    )) as { success?: boolean };
    expect(ha.createAutomation).toHaveBeenCalledTimes(1);
    expect(second.success).toBe(true);
  });

  it("without a conversation, nobody can confirm, so nothing is changed", async () => {
    // The AI Task path has no conversation: a change made there would apply unseen.
    for (const [tool, input] of [
      ["create_automation", createInput()],
      ["update_automation", { entity_id: "automation.x", alias: "Y" }],
      ["delete_automation", { entity_id: "automation.x" }],
    ] as const) {
      const result = (await handleToolCall(ha, tool, { ...input })) as { error?: string };
      expect(result.error).toMatch(/only be created, changed or deleted in a conversation/);
    }
    expect(ha.createAutomation).not.toHaveBeenCalled();
    expect(ha.deleteAutomation).not.toHaveBeenCalled();
  });

  it("a call the model got wrong does not hand back a confirmation", async () => {
    // Arguments of the wrong type are answered with an error, and the
    // confirmation stays as it was.
    for (const input of [
      { entity_id: ["automation.x"] },
      { entity_id: 7 },
    ]) {
      const result = (await handleToolCall(ha, "delete_automation", input, ctx("turn-A"))) as {
        error?: string;
        message?: string;
      };
      expect(result.error).toMatch(/requires an 'entity_id'/);
      expect(result.message).toBeUndefined();
    }
    const next = (await handleToolCall(ha, "delete_automation", { entity_id: "automation.x" }, ctx("turn-A"))) as {
      confirmation_required?: boolean;
    };
    expect(next.confirmation_required).toBe(true);
    expect(ha.deleteAutomation).not.toHaveBeenCalled();

    const badAlias = (await handleToolCall(
      ha,
      "create_automation",
      { ...createInput(), alias: 7 },
      ctx("turn-A")
    )) as { error?: string };
    expect(badAlias.error).toMatch(/requires an 'alias'/);
    const create = (await handleToolCall(ha, "create_automation", { ...createInput(), alias: "7" }, ctx("turn-A"))) as {
      confirmation_required?: boolean;
    };
    expect(create.confirmation_required).toBe(true);
    expect(ha.createAutomation).not.toHaveBeenCalled();
  });

  it("refuses to delete an automation the assistant cannot fully see", async () => {
    vi.mocked(ha.readAutomation).mockResolvedValue({
      alias: "Nives: X",
      mode: "single",
      hidden: ["action"],
    });
    const result = (await handleToolCall(ha, "delete_automation", { entity_id: "automation.x" }, ctx("turn-A"))) as {
      error?: string;
      confirmation_required?: boolean;
    };
    expect(result.error).toMatch(/can't delete it/);
    expect(result.confirmation_required).toBeUndefined();
    expect(ha.deleteAutomation).not.toHaveBeenCalled();
  });

  it("delete requires confirmation first, then deletes on a later-turn re-call", async () => {
    const first = (await handleToolCall(ha, "delete_automation", { entity_id: "automation.x" }, ctx("turn-A"))) as {
      confirmation_required?: boolean;
    };
    expect(ha.deleteAutomation).not.toHaveBeenCalled();
    expect(first.confirmation_required).toBe(true);

    const second = (await handleToolCall(ha, "delete_automation", { entity_id: "automation.x" }, ctx("turn-B"))) as {
      success?: boolean;
    };
    expect(ha.deleteAutomation).toHaveBeenCalledWith("9");
    expect(second.success).toBe(true);
  });
});

describe("filterExtractedFacts", () => {
  it("keeps valid facts", () => {
    const facts: ExtractedFact[] = [
      { content: "User prefers 22°C for the bedroom", category: "preference", confidence: 0.9 },
    ];
    const { kept, skipped } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(1);
    expect(skipped).toHaveLength(0);
  });

  it("skips facts shorter than 10 characters", () => {
    const facts: ExtractedFact[] = [
      { content: "Too short", category: "preference", confidence: 0.9 },
    ];
    const { kept, skipped } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(0);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toContain("too short");
  });

  it("skips facts with transient state patterns", () => {
    const transientFacts: ExtractedFact[] = [
      { content: "Kitchen light is currently displaying red color", category: "device" },
      { content: "Sensor is showing 22 degrees right now in the bedroom", category: "baseline" },
      { content: "The light was just turned on by the assistant", category: "device" },
      { content: "Temperature is now set to 25 degrees", category: "device" },
    ];
    const { kept, skipped } = filterExtractedFacts(transientFacts);
    expect(kept).toHaveLength(0);
    expect(skipped).toHaveLength(4);
    for (const s of skipped) {
      expect(s.reason).toContain("transient");
    }
  });

  it("skips facts with confidence below 0.2", () => {
    const facts: ExtractedFact[] = [
      { content: "User might prefer warm lighting", category: "preference", confidence: 0.1 },
    ];
    const { kept, skipped } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(0);
    expect(skipped[0].reason).toContain("low confidence");
  });

  it("keeps facts without confidence field (defaults to acceptable)", () => {
    const facts: ExtractedFact[] = [
      { content: "User prefers lights dim in the evening", category: "preference" },
    ];
    const { kept } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(1);
  });

  it("skips device spec/capability dump facts", () => {
    const facts: ExtractedFact[] = [
      { content: "light.led_strip_colors_kitchen supports RGBW and color_temp modes", category: "device", confidence: 0.9 },
      { content: "light.kitchen supports 170 effects including rainbow and fire", category: "device", confidence: 0.8 },
      { content: "The entity has supported_color modes of rgbw and xy", category: "device", confidence: 0.85 },
      { content: "Device supports brightness and on_off color modes", category: "device", confidence: 0.9 },
      { content: "The light has a firmware version 2.1.3 installed", category: "device", confidence: 0.7 },
      { content: "Light strip supports rgb color mode natively", category: "device", confidence: 0.8 },
    ];
    const { kept, skipped } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(0);
    expect(skipped).toHaveLength(6);
    for (const s of skipped) {
      expect(s.reason).toContain("device spec");
    }
  });

  it("skips command echo facts (restating what assistant did)", () => {
    const facts: ExtractedFact[] = [
      { content: "Kitchen light was set to red color by the assistant", category: "device", confidence: 0.8 },
      { content: "Bedroom brightness was changed to 50 percent", category: "device", confidence: 0.7 },
      { content: "Living room light was turned off at night", category: "device", confidence: 0.8 },
      { content: "Temperature has been set to 22 degrees in the bedroom", category: "baseline", confidence: 0.8 },
      { content: "The light color has been changed to blue", category: "device", confidence: 0.7 },
    ];
    const { kept, skipped } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(0);
    expect(skipped).toHaveLength(5);
    for (const s of skipped) {
      expect(s.reason).toContain("command echo");
    }
  });

  it("does not false-positive on legitimate facts containing similar words", () => {
    const facts: ExtractedFact[] = [
      { content: "User's name is Jure and he supports open source projects", category: "identity", confidence: 0.9 },
      { content: "User prefers warm white color temperature for evenings", category: "preference", confidence: 0.85 },
      { content: "User calls the kitchen LED strip Big Bertha", category: "device", confidence: 0.9 },
    ];
    const { kept, skipped } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(3);
    expect(skipped).toHaveLength(0);
  });

  it("applies all filters and returns mixed results", () => {
    const facts: ExtractedFact[] = [
      { content: "User's name is Jure", category: "identity", confidence: 1.0 },
      { content: "short", category: "preference", confidence: 0.9 },
      { content: "Light is currently red in the kitchen", category: "device", confidence: 0.8 },
      { content: "Maybe the user likes blue lights", category: "preference", confidence: 0.1 },
    ];
    const { kept, skipped } = filterExtractedFacts(facts);
    expect(kept).toHaveLength(1);
    expect(kept[0].content).toBe("User's name is Jure");
    expect(skipped).toHaveLength(3);
  });
});

describe("extractAndStoreFacts", () => {
  let memory: IMemoryStore;
  let extractor: IFactExtractor;

  beforeEach(() => {
    memory = {
      getFactsWithinTokenLimit: vi.fn().mockResolvedValue([
        { id: "old-1", content: "old fact", category: "preference" },
      ]),
      addFacts: vi.fn().mockResolvedValue(["new-id"]),
      mark: () => 0,
      goneSince: () => [],
    } as unknown as IMemoryStore;

    extractor = {
      extract: vi.fn().mockResolvedValue([
        {
          content: "User prefers 22°C for bedroom",
          category: "preference",
          confidence: 0.9,
          replaces: ["old-1"],
        },
      ]),
    } as unknown as IFactExtractor;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows the extractor the memory, and stores new facts together with what they replace", async () => {
    const count = await extractAndStoreFacts(
      memory,
      extractor,
      3000,
      "user-1",
      "I prefer 22",
      "Got it!"
    );

    expect(memory.getFactsWithinTokenLimit).toHaveBeenCalledWith("user-1", 3000, "I prefer 22");
    expect(extractor.extract).toHaveBeenCalledWith("I prefer 22", "Got it!", [
      { id: "old-1", content: "old fact", category: "preference" },
    ]);
    expect(memory.addFacts).toHaveBeenCalledWith("user-1", [
      { content: "User prefers 22°C for bedroom", category: "preference", confidence: 0.9, replaces: ["old-1"] },
    ]);
    expect(count).toBe(1);
  });

  it("stores multiple facts via batch and returns correct count", async () => {
    (extractor.extract as ReturnType<typeof vi.fn>).mockResolvedValue([
      { content: "Fact A is a long enough preference", category: "preference", confidence: 0.8, replaces: [] },
      { content: "Fact B is identity information", category: "identity", confidence: 0.9, replaces: [] },
      { content: "Fact C is baseline sensor data", category: "baseline", confidence: 0.7, replaces: [] },
    ]);
    (memory.addFacts as ReturnType<typeof vi.fn>).mockResolvedValue(["id-1", "id-2", "id-3"]);

    const count = await extractAndStoreFacts(
      memory,
      extractor,
      3000,
      "user-1",
      "msg",
      "resp"
    );

    expect(count).toBe(3);
    expect(memory.addFacts).toHaveBeenCalledTimes(1);
  });

  describe("when the memory changes while it is learning", () => {
    let dir: string;
    let store: SqliteMemoryStore;
    const learnAfter = async (meanwhile: () => unknown, content: string) => {
      const since = store.mark();
      vi.mocked(extractor.extract).mockImplementation(async () => {
        await meanwhile();
        return [{ content, category: "preference" as const, confidence: 0.9 }];
      });
      await extractAndStoreFacts(store, extractor, 3000, "user-1", "msg", "resp", [], since);
      return (await store.getFacts("user-1")).map((f) => f.content);
    };
    beforeEach(() => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      dir = mkdtempSync(path.join(tmpdir(), "learn-"));
      store = new SqliteMemoryStore(path.join(dir, "memory.db"));
    });
    afterEach(() => {
      vi.restoreAllMocks();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });

    it("does not bring back what was cleared", async () => {
      expect(await learnAfter(() => store.clearUserFacts("user-1"), "User prefers the bedroom at 22")).toEqual([]);
    });

    it("does not bring back what was forgotten, and still learns the rest", async () => {
      const [id] = await store.addFacts("user-1", [{ content: "User's dog is called Bruno", category: "identity" }]);
      const forget = () => store.deleteFact("user-1", id);
      expect(await learnAfter(forget, "The user's dog is called Bruno")).toEqual([]);
      expect(await learnAfter(() => {}, "User likes tea in the morning")).toEqual(["User likes tea in the morning"]);
    });

    it("does not bring back the earlier versions of what was forgotten either", async () => {
      const [old] = await store.addFacts("user-1", [{ content: "User's dog is called Fido", category: "identity" }]);
      const [id] = await store.addFacts("user-1", [{ content: "User's dog is called Bruno", category: "identity", replaces: [old] }]);
      expect(await learnAfter(() => store.deleteFact("user-1", id), "The user's dog is called Fido")).toEqual([]);

      const [again] = await store.addFacts("user-1", [{ content: "User's dog is called Fido", category: "identity" }]);
      await store.addFacts("user-1", [{ content: "User's dog is called Bruno", category: "identity", replaces: [again] }]);
      const purge = () => store.deleteReplaced("user-1", "user's dog is called fido");
      expect(await learnAfter(purge, "The user's dog is called Fido")).toEqual(["User's dog is called Bruno"]);
    });

    it("learns an earlier value again when the user goes back to it while confirming", async () => {
      const at = (degrees: number) => `User prefers ${degrees}°C in the evening`;
      const learnsOnYes = async (message: string, forgetTargets: string[]) => {
        await store.clearUserFacts("user-1");
        const [old] = await store.addFacts("user-1", [{ content: at(20), category: "preference" }]);
        const [id] = await store.addFacts("user-1", [{ content: at(22), category: "preference", replaces: [old] }]);
        const since = store.mark();
        await store.deleteFact("user-1", id);
        vi.mocked(extractor.extract).mockResolvedValue([{ content: at(20), category: "preference" }]);
        await extractAndStoreFacts(store, extractor, 3000, "user-1", message, "resp", forgetTargets, since);
        return (await store.getFacts("user-1")).map((f) => f.content);
      };
      expect(await learnsOnYes("yes, I like it at 20 again", [at(22)])).toEqual([at(20)]);
      expect(await learnsOnYes("yes, forget it", [at(22)])).toEqual([]);
      // Said in a turn from before the forgetting, which only now gets to learn.
      expect(await learnsOnYes("I like it at 20", [])).toEqual([]);
    });

    it("stores nothing it learned before the earlier memories arrived", async () => {
      store.importPending = true;
      const arrive = () =>
        store.importFacts([
          { userId: "user-1", content: "User prefers the bedroom at 20", category: "preference", confidence: 1, createdAt: new Date() },
        ]);
      const since = store.mark();
      await extractAndStoreFacts(store, extractor, 3000, "user-1", "msg", "resp", [], since);
      expect(extractor.extract).not.toHaveBeenCalled();
      arrive();
      await extractAndStoreFacts(store, extractor, 3000, "user-1", "msg", "resp", [], since);
      expect((await store.getFacts("user-1")).map((f) => f.content)).toEqual(["User prefers the bedroom at 20"]);
    });

    it("is not bothered by what another user does", async () => {
      expect(await learnAfter(() => store.clearUserFacts("user-2"), "User prefers the bedroom at 22")).toHaveLength(1);
    });
  });

  it("returns 0 when extraction yields no facts", async () => {
    (extractor.extract as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const count = await extractAndStoreFacts(
      memory,
      extractor,
      3000,
      "user-1",
      "msg",
      "resp"
    );

    expect(count).toBe(0);
    expect(memory.addFacts).not.toHaveBeenCalled();
  });

  it("never logs what a fact says", async () => {
    const out = [vi.spyOn(console, "log"), vi.spyOn(console, "debug")].map((spy) => spy.mockImplementation(() => {}));
    vi.mocked(extractor.extract).mockResolvedValue([
      { content: "The bumblebee lamp is in the hallway", category: "device", confidence: 1 },
      { content: "Alarm code word is bumblebee", category: "identity", confidence: 1 },
      { content: "The bumblebee light is currently red", category: "device", confidence: 1 },
      { content: "User's password hint is bumblebee", category: "identity", confidence: 1 },
    ]);
    await extractAndStoreFacts(memory, extractor, 3000, "user-1", "msg", "resp", ["User's password hint is bumblebee"]);
    expect(memory.addFacts).toHaveBeenCalledOnce();
    expect(JSON.stringify(out.map((spy) => spy.mock.calls))).not.toContain("bumblebee");
    vi.restoreAllMocks();
  });

  it("filters out garbage facts before storing", async () => {
    (extractor.extract as ReturnType<typeof vi.fn>).mockResolvedValue([
      { content: "User prefers 22°C for bedroom", category: "preference", confidence: 0.9, replaces: [] },
      { content: "Light is currently red in the kitchen", category: "device", confidence: 0.8, replaces: [] },
      { content: "too short", category: "preference", confidence: 0.9, replaces: [] },
    ]);
    (memory.addFacts as ReturnType<typeof vi.fn>).mockResolvedValue(["id-1"]);

    const count = await extractAndStoreFacts(
      memory,
      extractor,
      3000,
      "user-1",
      "msg",
      "resp"
    );

    expect(count).toBe(1);
    expect(memory.addFacts).toHaveBeenCalledWith("user-1", [
      { content: "User prefers 22°C for bedroom", category: "preference", confidence: 0.9, replaces: [] },
    ]);
  });
});

describe("normalizeTimestamp", () => {
  it("passes through timestamps with Z suffix unchanged", () => {
    expect(normalizeTimestamp("2026-01-15T20:00:00Z")).toBe("2026-01-15T20:00:00Z");
    expect(normalizeTimestamp("2026-01-15T20:00:00.000Z")).toBe("2026-01-15T20:00:00.000Z");
  });

  it("passes through timestamps with +HH:MM offset unchanged", () => {
    expect(normalizeTimestamp("2026-01-15T20:00:00+01:00")).toBe("2026-01-15T20:00:00+01:00");
    expect(normalizeTimestamp("2026-01-15T20:00:00-05:00")).toBe("2026-01-15T20:00:00-05:00");
  });

  it("passes through timestamps with +HHMM offset unchanged", () => {
    expect(normalizeTimestamp("2026-01-15T20:00:00+0100")).toBe("2026-01-15T20:00:00+0100");
  });

  it("appends Z to bare timestamps", () => {
    expect(normalizeTimestamp("2026-01-15T20:00:00")).toBe("2026-01-15T20:00:00Z");
    expect(normalizeTimestamp("2026-01-15T20:00:00.000")).toBe("2026-01-15T20:00:00.000Z");
  });

  it("returns undefined for undefined input", () => {
    expect(normalizeTimestamp(undefined)).toBeUndefined();
  });
});

describe("handleToolCall get_history normalization", () => {
  let ha: HomeAssistantClient;

  beforeEach(() => {
    ha = {
      getState: vi.fn().mockResolvedValue({ state: "on" }),
      getEntities: vi.fn().mockResolvedValue([]),
      searchEntities: vi.fn().mockResolvedValue([]),
      callService: vi.fn().mockResolvedValue({ success: true }),
      callServiceAsAssistant: vi.fn().mockResolvedValue({ success: true }),
      getHistory: vi.fn().mockResolvedValue([{ state: "22" }]),
    } as unknown as HomeAssistantClient;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes bare start_time and end_time by appending Z", async () => {
    await handleToolCall(ha, "get_history", {
      entity_id: "sensor.temp",
      start_time: "2026-01-15T20:00:00",
      end_time: "2026-01-15T21:00:00",
    });

    expect(ha.getHistory).toHaveBeenCalledWith(
      "sensor.temp",
      "2026-01-15T20:00:00Z",
      "2026-01-15T21:00:00Z"
    );
  });

  it("passes through timestamps that already have timezone info", async () => {
    await handleToolCall(ha, "get_history", {
      entity_id: "sensor.temp",
      start_time: "2026-01-15T20:00:00+01:00",
      end_time: "2026-01-15T21:00:00Z",
    });

    expect(ha.getHistory).toHaveBeenCalledWith(
      "sensor.temp",
      "2026-01-15T20:00:00+01:00",
      "2026-01-15T21:00:00Z"
    );
  });

  it("never logs a code, also inside a part sent as JSON text", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const action = [{ action: "lock.unlock", data: { code: "4711", note: "kept" } }];
    await handleToolCall(ha, "call_service", { domain: "lock", service: "unlock", data: { code: 4711 } });
    await handleToolCall(ha, "create_automation", { alias: "x", action });
    await handleToolCall(ha, "create_automation", { alias: "x", action: JSON.stringify(action) });
    vi.mocked(ha.callServiceAsAssistant).mockRejectedValueOnce(new Error("HA API error 400: Invalid code 4711"));
    await handleToolCall(ha, "call_service", { domain: "lock", service: "unlock", data: { user_code: "4711" } });
    const out = JSON.stringify(log.mock.calls);
    log.mockRestore();
    expect(out).toContain("HA API error 400");
    expect(out).not.toContain("4711");
    expect(out.match(/kept/g)).toHaveLength(2);
  });

  it("passes undefined timestamps through without normalization", async () => {
    await handleToolCall(ha, "get_history", {
      entity_id: "sensor.temp",
    });

    expect(ha.getHistory).toHaveBeenCalledWith(
      "sensor.temp",
      undefined,
      undefined
    );
  });
});

describe("handleToolCall forget_memory", () => {
  const CONV = "conv-forget-handler";
  const ha = {} as unknown as HomeAssistantClient;
  let memory: IMemoryStore;

  const fact = (id: string, content: string) => ({
    id,
    userId: "user-1",
    content,
    category: "identity" as const,
    confidence: 1,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    confirmedAt: new Date("2026-01-01T00:00:00Z"),
  });
  const CANARY = "User's test canary word is bumblebee";

  const ctx = (turnId: string): ToolContext => ({
    conversationId: CONV,
    turnId: nextTurn(turnId),
    userId: "user-1",
    memory,
  });

  beforeEach(() => {
    clearConfirmation(CONV);
    memory = {
      getFacts: vi.fn().mockResolvedValue([fact("f-1", CANARY)]),
      getReplaced: vi.fn().mockResolvedValue([]),
      deleteFact: vi.fn().mockResolvedValue(true),
      mark: () => 0,
      goneSince: () => [],
    } as unknown as IMemoryStore;
  });

  afterEach(() => vi.clearAllMocks());

  it("errors without memory/userId in context and deletes nothing", async () => {
    const result = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { conversationId: CONV, turnId: "t1" })) as { error?: string };
    expect(result.error).toBeDefined();
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("errors on an empty query", async () => {
    const result = (await handleToolCall(ha, "forget_memory", { query: "  ", confirmed: true }, ctx("t1"))) as { error?: string };
    expect(result.error).toContain("query");
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("returns no_match without deleting, and leaks no confirmation slot", async () => {
    const miss = (await handleToolCall(ha, "forget_memory", { query: "the weather in Ljubljana", confirmed: true }, ctx("t1"))) as { no_match?: boolean };
    expect(miss.no_match).toBe(true);
    expect(memory.deleteFact).not.toHaveBeenCalled();

    // A later-turn call that DOES resolve must still be a preview, not a commit.
    const later = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"))) as { confirmation_required?: boolean };
    expect(later.confirmation_required).toBe(true);
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("returns disambiguation candidates without deleting or arming the gate", async () => {
    memory.getFacts = vi.fn().mockResolvedValue([
      fact("f-bed", "User prefers the bedroom at 20 degrees"),
      fact("f-bath", "User prefers the bathroom at 20 degrees"),
    ]);
    const result = (await handleToolCall(ha, "forget_memory", { query: "user prefers at 20 degrees", confirmed: true }, ctx("t1"))) as {
      needs_disambiguation?: boolean;
      candidates?: string[];
    };
    expect(result.needs_disambiguation).toBe(true);
    expect(result.candidates).toHaveLength(2);
    expect(memory.deleteFact).not.toHaveBeenCalled();

    // Picking one candidate in a later turn must PREVIEW, not commit.
    const pick = (await handleToolCall(ha, "forget_memory", { query: "User prefers the bedroom at 20 degrees", confirmed: true }, ctx("t2"))) as { confirmation_required?: boolean };
    expect(pick.confirmation_required).toBe(true);
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("first matching call previews with the exact content and flags it for extraction filtering", async () => {
    const context = ctx("t1");
    const result = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, context)) as {
      confirmation_required?: boolean;
      memory_to_forget?: string;
    };
    expect(result.confirmation_required).toBe(true);
    expect(result.memory_to_forget).toBe(CANARY);
    expect(context.forgetTargets).toContain(CANARY);
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("re-calling in the SAME turn still previews", async () => {
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    const second = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"))) as { confirmation_required?: boolean };
    expect(second.confirmation_required).toBe(true);
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("commits on a later-turn re-call with the same query", async () => {
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    const second = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"))) as {
      success?: boolean;
      forgotten?: string;
    };
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "f-1");
    expect(second.success).toBe(true);
    expect(second.forgotten).toBe(CANARY);
  });

  it("previews again when the same request is sent once more", async () => {
    const message = "forget my test canary word";
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { ...ctx("t1"), message });
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { ...ctx("t2"), message })).toMatchObject({
      confirmation_required: true,
    });
    expect(memory.deleteFact).not.toHaveBeenCalled();
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { ...ctx("t3"), message: "yes" })).toMatchObject({
      success: true,
    });
  });

  it("does not take the request for a yes after it asked which memory was meant", async () => {
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-1", "My dog is called Fido"), fact("f-2", "My dog is called Bruno")]);
    const opening = "Please forget my dog's name";
    const ask = (turnId: string, query: string, message: string, previous?: "question") =>
      handleToolCall(ha, "forget_memory", { query, confirmed: true }, { ...ctx(turnId), message, previous });
    expect(await ask("t1", "My dog is called", opening)).toMatchObject({ needs_disambiguation: true });
    expect(await ask("t2", "My dog is called Fido", "Fido", "question")).toMatchObject({ confirmation_required: true });
    expect(await ask("t3", "My dog is called Fido", opening, "question")).toMatchObject({ confirmation_required: true });
    expect(memory.deleteFact).not.toHaveBeenCalled();
    expect(await ask("t4", "My dog is called Fido", "yes", "question")).toMatchObject({ success: true });
  });

  it("takes a second yes for a yes when the first one answered the assistant", async () => {
    const yes = { message: "yes", previous: "question" as const };
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { ...ctx("t1"), ...yes });
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { ...ctx("t2"), ...yes })).toMatchObject({
      success: true,
    });
  });

  it("asks a REWORDED yes for the exact text, and commits on that in the same turn", async () => {
    await handleToolCall(ha, "forget_memory", { query: "my test canary word is bumblebee" }, ctx("t1"));
    const reworded = await handleToolCall(ha, "forget_memory", { query: "users test canary word is bumblebee", confirmed: true }, ctx("t2"));
    expect(reworded).toMatchObject({ confirmation_required: true, memory_to_forget: CANARY });
    expect(memory.deleteFact).not.toHaveBeenCalled();
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"))).toMatchObject({ success: true });
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "f-1");
  });

  it("forgets nothing on a call that doesn't say the user agreed, and leaves the question open", async () => {
    await handleToolCall(ha, "forget_memory", { query: CANARY }, ctx("t1"));
    for (const confirmed of [undefined, false, "no", 1, [true], ["true"]]) {
      const checked = await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed }, { ...ctx("t2"), message: "Why do you still have that?" });
      expect(checked).toMatchObject({ confirmation_required: true, memory_to_forget: CANARY });
      expect((checked as { message: string }).message).toMatch(/NOT done yet/);
    }
    expect(memory.deleteFact).not.toHaveBeenCalled();
    // Some models send every argument as text.
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: " True" }, { ...ctx("t3"), message: "Yes" })).toMatchObject({ success: true });
    expect(memory.deleteFact).toHaveBeenCalledTimes(1);
  });

  it("re-previews instead of deleting when the confirm turn resolves to a DIFFERENT fact", async () => {
    memory.getFacts = vi.fn().mockResolvedValue([
      fact("f-1", CANARY),
      fact("f-2", "User's name is Alex"),
    ]);
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    const second = (await handleToolCall(ha, "forget_memory", { query: "User's name is Alex", confirmed: true }, ctx("t2"))) as { confirmation_required?: boolean };
    expect(second.confirmation_required).toBe(true);
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("deletes every id of a duplicate-content group", async () => {
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-1", CANARY), fact("f-2", CANARY)]);
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"));
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "f-1");
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "f-2");
  });

  it("reports failure when deletion fails, then a next-turn retry commits without a fresh confirm", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    memory.deleteFact = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(true);
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    const failed = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"))) as { error?: string };
    expect(failed.error).toBeDefined();

    previousTurn = ""; // The model said nothing after the failure.
    const retry = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t3"))) as { success?: boolean };
    expect(retry.success).toBe(true);
  });

  it("promises nothing about the next time when a deletion fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    memory.deleteFact = vi.fn().mockRejectedValue(new Error("disk full"));
    const message = "Forget my canary word";
    const ask = (turnId: string, said: string) => handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { ...ctx(turnId), message: said });
    await ask("t1", message);
    expect(await ask("t2", "yes")).toMatchObject({ error: expect.stringContaining("may have to confirm once more") });
    expect(await ask("t3", message)).toMatchObject({ confirmation_required: true });
  });

  it("does not delete on the model's own retry in the turn that failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    memory.deleteFact = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(true);
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"));
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"))).toMatchObject({ confirmation_required: true });
    const older = { ...ctx("t2"), turnId: "t0", arrived: 0 };
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, older)).toMatchObject({ confirmation_required: true });
    expect(memory.deleteFact).toHaveBeenCalledTimes(1);

    previousTurn = ""; // The model said nothing after the failure.
    expect(await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t3"))).toMatchObject({ success: true });
  });

  it("counts a fact that is gone already as forgotten", async () => {
    memory.deleteFact = vi.fn().mockResolvedValue(false);
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    const result = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"))) as { success?: boolean };
    expect(result.success).toBe(true);
  });

  describe("when it should be possible to put the memory back", () => {
    const forget = (turnId: string, query = CANARY) =>
      handleToolCall(ha, "forget_memory", { query, confirmed: true }, { ...ctx(turnId), keepForgotten: true });

    beforeEach(() => {
      memory.hideFact = vi.fn().mockResolvedValue(true);
    });

    it("hides it after the yes, and says where it can be put back", async () => {
      expect(await forget("t1")).toMatchObject({ confirmation_required: true });
      expect(memory.hideFact).not.toHaveBeenCalled();
      const result = (await forget("t2")) as { success?: boolean; summary: string; message: string };
      expect(result.success).toBe(true);
      expect(memory.hideFact).toHaveBeenCalledWith("user-1", "f-1");
      expect(memory.deleteFact).not.toHaveBeenCalled();
      expect(result.summary).toContain("30 days");
      expect(result.summary + result.message).toMatch(/Nives page/);
      expect(result.summary).not.toMatch(/for good\.$|gone/);
    });

    it("deletes a code at once all the same", async () => {
      const code = "The alarm code is 4711";
      memory.getFacts = vi.fn().mockResolvedValue([fact("f-code", code)]);
      await forget("t1", code);
      const result = (await forget("t2", code)) as { success?: boolean; summary: string };
      expect(result.success).toBe(true);
      expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "f-code");
      expect(memory.hideFact).not.toHaveBeenCalled();
      expect(result.summary).toContain("gone for good");
    });

    it("says so when it didn't work, and takes the next request as confirmed", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(memory.hideFact).mockRejectedValueOnce(new Error("disk full"));
      await forget("t1");
      expect(await forget("t2")).toHaveProperty("error");
      expect(await forget("t3")).toMatchObject({ success: true });
    });
  });

  it("never logs what is to be forgotten", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"));
    expect(JSON.stringify(log.mock.calls)).not.toContain("bumblebee");
  });

  it("flags candidates and near-misses for extraction filtering too", async () => {
    // Near-miss: the suggestion is forget-flavored, so it must not be re-learned.
    const missCtx = ctx("t1");
    await handleToolCall(ha, "forget_memory", { query: "my test canary word thing", confirmed: true }, missCtx);
    expect(missCtx.forgetTargets).toContain(CANARY);

    memory.getFacts = vi.fn().mockResolvedValue([
      fact("f-bed", "User prefers the bedroom at 20 degrees"),
      fact("f-bath", "User prefers the bathroom at 20 degrees"),
    ]);
    const ambCtx = ctx("t2");
    await handleToolCall(ha, "forget_memory", { query: "user prefers at 20 degrees", confirmed: true }, ambCtx);
    expect(ambCtx.forgetTargets).toEqual(
      expect.arrayContaining([
        "User prefers the bedroom at 20 degrees",
        "User prefers the bathroom at 20 degrees",
      ])
    );
  });

  it("flags the committed memory so extraction cannot re-learn it", async () => {
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));
    const commitCtx = ctx("t2");
    await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, commitCtx);
    expect(commitCtx.forgetTargets).toContain(CANARY);
  });

  it("REFUSES when there is no conversation continuity — it cannot be confirmed, so it must not delete", async () => {
    // This asserted the opposite until 2.4.18. The AI Task entity posts with no
    // conversationId by design (ai_task.py), and gets the full tool set, so the
    // fall-through meant one generate_data run — including the camera-image
    // path — could erase a memory on the first call with nobody asked.
    const result = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, { userId: "user-1", memory })) as {
      error?: string;
      success?: boolean;
    };
    expect(memory.deleteFact).not.toHaveBeenCalled();
    expect(result.success).toBeUndefined();
    expect(result.error).toMatch(/conversation/i);
  });

  it("REFUSES the exact ai_task request shape (userId + customPrompt, no conversationId)", async () => {
    const aiTaskCtx = { userId: "user-1", memory }; // no conversationId, no turnId
    const result = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, aiTaskCtx)) as { error?: string };
    expect(result.error).toBeDefined();
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("still refuses when only turnId is missing", async () => {
    const result = (await handleToolCall(ha, "forget_memory", { query: CANARY, confirmed: true }, {
      conversationId: CONV, userId: "user-1", memory,
    })) as { error?: string };
    expect(result.error).toBeDefined();
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("coexists with a pending automation preview without cross-firing", async () => {
    const gateHa = {
      createAutomation: vi.fn().mockResolvedValue({ id: "1", alias: "Nives: X", entity_id: "automation.x" }),
      checkAutomationCreate: vi.fn().mockResolvedValue(undefined),
      checkAutomationUpdate: vi.fn().mockResolvedValue(undefined),
    } as unknown as HomeAssistantClient;
    const auto = { alias: "X", trigger: { platform: "time", at: "12:00" }, action: { service: "notify.foo" } };

    await handleToolCall(gateHa, "create_automation", auto, ctx("t1"));
    await handleToolCall(gateHa, "forget_memory", { query: CANARY, confirmed: true }, ctx("t1"));

    // Confirming the forget must not create the automation.
    const forget = (await handleToolCall(gateHa, "forget_memory", { query: CANARY, confirmed: true }, ctx("t2"))) as { success?: boolean };
    expect(forget.success).toBe(true);
    expect(gateHa.createAutomation).not.toHaveBeenCalled();

    // The automation preview is still pending and confirmable on its own.
    const create = (await handleToolCall(gateHa, "create_automation", auto, ctx("t3"))) as { success?: boolean };
    expect(create.success).toBe(true);
    expect(gateHa.createAutomation).toHaveBeenCalledTimes(1);
  });
});

describe("extractAndStoreFacts forget filtering", () => {
  let memory: IMemoryStore;
  let extractor: IFactExtractor;

  const extracted = (facts: ExtractedFact[]) =>
    ({ extract: vi.fn().mockResolvedValue(facts) }) as unknown as IFactExtractor;

  beforeEach(() => {
    memory = {
      getFactsWithinTokenLimit: vi.fn().mockResolvedValue([]),
      addFacts: vi.fn().mockResolvedValue(["new-1"]),
      deleteFact: vi.fn().mockResolvedValue(true),
      mark: () => 0,
      goneSince: () => [],
    } as unknown as IMemoryStore;
  });

  afterEach(() => vi.clearAllMocks());

  it("stores everything when no forget happened in the turn", async () => {
    extractor = extracted([
      { content: "User's name is HAL 9000", category: "identity", confidence: 1 },
    ]);
    const n = await extractAndStoreFacts(memory, extractor, 3000, "user-1", "call me HAL 9000", "Got it");
    expect(n).toBe(1);
    expect(memory.addFacts).toHaveBeenCalledWith("user-1", [
      expect.objectContaining({ content: "User's name is HAL 9000" }),
    ]);
  });

  it("drops a fact that re-learns the memory just forgotten, keeps the replacement", async () => {
    // The exact issue #54 shape: forget the old identity, set a new one, same breath.
    extractor = extracted([
      { content: "User's name is Jure", category: "identity", confidence: 1 },
      { content: "User's name is HAL 9000", category: "identity", confidence: 1 },
    ]);
    const n = await extractAndStoreFacts(
      memory,
      extractor,
      3000,
      "user-1",
      "forget that my name is Jure, my name is now HAL 9000",
      "Forgotten. I'll call you HAL 9000.",
      ["User's name is Jure"]
    );
    expect(n).toBe(1);
    const stored = (memory.addFacts as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(stored).toHaveLength(1);
    expect(stored[0].content).toBe("User's name is HAL 9000");
  });

  it("drops a REWORDED re-learn of the forgotten memory", async () => {
    extractor = extracted([
      { content: "The user's name is Jure", category: "identity", confidence: 1 },
    ]);
    const n = await extractAndStoreFacts(
      memory,
      extractor,
      3000,
      "user-1",
      "forget my name",
      "Forgotten.",
      ["User's name is Jure"]
    );
    expect(n).toBe(0);
    expect(memory.addFacts).not.toHaveBeenCalled();
  });

  it("keeps an unrelated fact even when a forget happened in the same turn", async () => {
    extractor = extracted([
      { content: "User prefers the bedroom at 20 degrees", category: "preference", confidence: 1 },
    ]);
    const n = await extractAndStoreFacts(
      memory,
      extractor,
      3000,
      "user-1",
      "forget my canary word; also I like the bedroom at 20",
      "Done.",
      ["User's test canary word is bumblebee"]
    );
    expect(n).toBe(1);
  });
});

describe("handleToolCall forget_memory — previewed memory vanishes before confirm", () => {
  // Live on real HA: the async extractor's `replaces` path deletes the old fact
  // between preview and "yes", so the confirm call must NOT re-resolve onto the
  // replacement and offer to forget the name the user just set.
  const CONV = "conv-forget-race";
  const ha = {} as unknown as HomeAssistantClient;
  let memory: IMemoryStore;

  const fact = (id: string, content: string) => ({
    id, userId: "user-1", content,
    category: "identity" as const, confidence: 1,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    confirmedAt: new Date("2026-01-01T00:00:00Z"),
  });
  const ctx = (turnId: string): ToolContext => ({
    conversationId: CONV, turnId: nextTurn(turnId), userId: "user-1", memory,
  });

  /** What the tests below replace. The handler only asks about these once they are no longer in use. */
  const REPLACED = [
    "User's name is Jure",
    "Calibration -5",
    "Bedroom sensor calibration -5",
    "Kitchen sensor calibration -5",
    "My dog is called Fido",
    "My dog is called Max",
    "The alarm code is 4711",
  ];

  beforeEach(() => {
    clearConfirmation(CONV);
    memory = {
      getFacts: vi.fn().mockResolvedValue([fact("f-old", "User's name is Jure")]),
      getReplaced: vi.fn().mockResolvedValue(
        REPLACED.map((content) => ({ id: content, content, category: "identity", replacedAt: new Date(), forgotten: false }))
      ),
      deleteFact: vi.fn().mockResolvedValue(true),
      deleteReplaced: vi.fn().mockResolvedValue(undefined),
      mark: () => 0,
      goneSince: () => [],
    } as unknown as IMemoryStore;
  });

  afterEach(() => vi.clearAllMocks());

  it("reports already_gone instead of targeting the replacement fact", async () => {
    const preview = (await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, ctx("t1"))) as {
      confirmation_required?: boolean;
    };
    expect(preview.confirmation_required).toBe(true);

    // Extractor replaced the fact in between: old gone, new name stored.
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-new", "User's name is HAL 9000")]);

    const confirm = (await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, ctx("t2"))) as {
      already_gone?: boolean;
      confirmation_required?: boolean;
      memory_to_forget?: string;
    };
    expect(confirm.already_gone).toBe(true);
    expect(confirm.confirmation_required).toBeUndefined();
    expect(confirm.memory_to_forget).toBeUndefined();
    expect(memory.deleteFact).not.toHaveBeenCalled();
    // The replaced fact is hidden, not gone: forgetting has to reach it.
    expect(memory.deleteReplaced).toHaveBeenCalledWith("user-1", "User's name is Jure");
  });

  it("knows the replaced memory by its text, however the minus is spaced", async () => {
    for (const query of ["Calibration-5", "Calibration -5"]) {
      clearConfirmation(CONV);
      vi.mocked(memory.deleteReplaced).mockClear();
      memory.getFacts = vi.fn().mockResolvedValue([fact("f-old", "Calibration -5")]);
      await handleToolCall(ha, "forget_memory", { query: "Calibration -5", confirmed: true }, ctx("t1"));
      memory.getFacts = vi.fn().mockResolvedValue([fact("f-new", "Calibration 5")]);
      await handleToolCall(ha, "forget_memory", { query: "Calibration 5", confirmed: true }, ctx("t2"));
      expect(await handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx("t3"))).toMatchObject({ already_gone: true });
      expect(memory.deleteReplaced).toHaveBeenCalledWith("user-1", "Calibration -5");
      expect(memory.deleteFact).not.toHaveBeenCalled();
    }
  });

  it("does not take one room's memory for another's", async () => {
    const [bedroom, kitchen] = ["Bedroom sensor calibration -5", "Kitchen sensor calibration -5"];
    for (const query of ["Kitchen sensor calibration: -5", "the kitchen sensor calibration -5"]) {
      for (const order of [[bedroom, kitchen], [kitchen, bedroom]]) {
        for (const left of [[], [fact("f-kitchen", kitchen)]]) {
          clearConfirmation(CONV);
          vi.mocked(memory.deleteReplaced).mockClear();
          memory.getFacts = vi.fn().mockResolvedValue(order.map((text) => fact(text, text)));
          for (const text of order) await handleToolCall(ha, "forget_memory", { query: text, confirmed: true }, ctx("t1"));
          memory.getFacts = vi.fn().mockResolvedValue([fact("f-b7", "Bedroom sensor calibration -7"), ...left]);
          vi.mocked(memory.deleteFact).mockClear();
          const first = await handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx("t2"));
          // It has to be named exactly before anything happens to it.
          if (left.length === 0) expect((first as { suggestions: string[] }).suggestions[0]).toBe(kitchen);
          else expect(first).toMatchObject({ confirmation_required: true, memory_to_forget: kitchen });
          expect(memory.deleteReplaced).not.toHaveBeenCalled();
          expect(memory.deleteFact).not.toHaveBeenCalled();
          await handleToolCall(ha, "forget_memory", { query: kitchen, confirmed: true }, ctx("t2"));
          expect(vi.mocked(memory.deleteReplaced).mock.calls).toEqual(left.length ? [] : [["user-1", kitchen]]);
          expect(vi.mocked(memory.deleteFact).mock.calls).toEqual(left.length ? [["user-1", "f-kitchen"]] : []);
        }
      }
    }
  });

  it("quotes the one that was named when several were replaced", async () => {
    const dogs = ["My dog is called Fido", "My dog is called Max"];
    memory.getFacts = vi.fn().mockResolvedValue(dogs.map((dog) => fact(dog, dog)));
    for (const query of dogs) await handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx("t1"));
    memory.getFacts = vi.fn().mockResolvedValue([]);
    const again = { ...ctx("t2"), message: "" };
    expect(await handleToolCall(ha, "forget_memory", { query: dogs[1], confirmed: true }, again)).toMatchObject({ memory_to_forget: dogs[1] });
  });

  it("asks before it deletes what was replaced, too", async () => {
    const message = "Please forget that my name is Jure";
    const forget = (turnId: string, said = message) =>
      handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, { ...ctx(turnId), message: said });
    await forget("t1");
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-new", "User's name is HAL 9000")]);
    expect(await forget("t2")).toMatchObject({ confirmation_required: true, memory_to_forget: "User's name is Jure" });
    expect(memory.deleteReplaced).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(memory.deleteReplaced).mockRejectedValueOnce(new Error("disk full"));
    expect(await forget("t2b", "yes")).toHaveProperty("error");
    vi.mocked(memory.deleteReplaced).mockClear();
    const older = { ...ctx("t2b"), turnId: "t0", arrived: 0 };
    const asked = await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, older);
    expect(asked).toMatchObject({ confirmation_required: true, memory_to_forget: "User's name is Jure" });
    const reworded = await handleToolCall(ha, "forget_memory", { query: "my name is jure", confirmed: true }, { ...older, turnId: "t0b" });
    expect(reworded).toMatchObject({ no_match: true });
    expect((reworded as { suggestions: string[] }).suggestions[0]).toBe("User's name is Jure");
    expect(await forget("t3", "yes")).toMatchObject({ already_gone: true });
    expect(memory.deleteReplaced).toHaveBeenCalledTimes(1);
  });

  it("leaves what was replaced where it can be put back, when that is wanted", async () => {
    const forget = (turnId: string, query: string) =>
      handleToolCall(ha, "forget_memory", { query, confirmed: true }, { ...ctx(turnId), keepForgotten: true });
    await forget("t1", "User's name is Jure");
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-new", "User's name is HAL 9000")]);
    const result = (await forget("t2", "User's name is Jure")) as { message: string };
    expect(result).toMatchObject({ already_gone: true });
    expect(result.message).toMatch(/Nives page/);
    expect(memory.deleteReplaced).not.toHaveBeenCalled();
    expect(memory.deleteFact).not.toHaveBeenCalled();

    // A code can't be put back, so there is nothing to keep it for.
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-code", "The alarm code is 4711")]);
    await forget("t3", "The alarm code is 4711");
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-alarm", "The alarm is the Ajax one")]);
    await forget("t4", "The alarm code is 4711");
    expect(memory.deleteReplaced).toHaveBeenCalledWith("user-1", "The alarm code is 4711");
  });

  it("does not let the turn teach back what it asks about", async () => {
    await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, ctx("t1"));
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-new", "User's name is HAL 9000")]);
    const again = { ...ctx("t2"), message: "" };
    await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, again);
    expect(again.forgetTargets).toEqual(["User's name is Jure"]);
  });

  it("a request for a memory that is there is about that one, whatever was previewed", async () => {
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-old", "User's dog is called Fido")]);
    const preview = await handleToolCall(ha, "forget_memory", { query: "User's dog is called Fido", confirmed: true }, ctx("t0"));
    expect(preview).toMatchObject({ confirmation_required: true });
    memory.getFacts = vi.fn().mockResolvedValue([fact("f-new", "User's dog is called Bruno")]);
    const result = await handleToolCall(ha, "forget_memory", { query: "User's dog is called Bruno", confirmed: true }, ctx("t2"));
    expect(result).toMatchObject({ confirmation_required: true, memory_to_forget: "User's dog is called Bruno" });
  });

  it("a yes counts only for the person it was asked", async () => {
    const ana = await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, ctx("t1"));
    expect(ana).toMatchObject({ confirmation_required: true });
    const bor = await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, { ...ctx("t2"), userId: "user-2" });
    expect(bor).toMatchObject({ confirmation_required: true });
    expect(memory.deleteFact).not.toHaveBeenCalled();
  });

  it("does not hijack an unrelated forget while another preview is stale", async () => {
    await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, ctx("t1"));
    memory.getFacts = vi.fn().mockResolvedValue([
      fact("f-canary", "User's test canary word is bumblebee"),
    ]);
    // A different memory entirely → normal preview flow, not already_gone.
    const other = (await handleToolCall(
      ha, "forget_memory", { query: "User's test canary word is bumblebee", confirmed: true }, ctx("t2")
    )) as { already_gone?: boolean; confirmation_required?: boolean };
    expect(other.already_gone).toBeUndefined();
    expect(other.confirmation_required).toBe(true);
  });

  it("still commits normally when the previewed memory is still there", async () => {
    await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, ctx("t1"));
    const confirm = (await handleToolCall(ha, "forget_memory", { query: "User's name is Jure", confirmed: true }, ctx("t2"))) as {
      success?: boolean;
    };
    expect(confirm.success).toBe(true);
    expect(memory.deleteFact).toHaveBeenCalledWith("user-1", "f-old");
  });
});

describe("handleToolCall forget_memory — a memory that is no longer in use", () => {
  const CONV = "conv-forget-kept";
  const ha = {} as unknown as HomeAssistantClient;
  const REX = "The dog is called Rex";
  let dir: string;
  let store: SqliteMemoryStore;
  let turns = 0;

  type Result = {
    success?: boolean; confirmation_required?: boolean; no_match?: boolean; memory_to_forget?: string;
    suggestions?: string[]; message: string;
  };
  const using = async () => (await store.getFacts("user-1")).map((f) => f.content);
  /** One message of the user, in which the model calls the tool. */
  const forget = async (query: string, who: "signed in" | "voice", conversationId = CONV) => {
    const ctx: ToolContext = {
      conversationId, turnId: nextTurn(`kept-${++turns}`), userId: "user-1", memory: store, keepForgotten: who === "voice",
    };
    return { ...((await handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx)) as Result), targets: ctx.forgetTargets };
  };
  const learn = async (content: string, replaces?: string[]) =>
    (await store.addFacts("user-1", [{ content, category: "identity", replaces }]))[0]!;
  const kept = async () => (await store.getReplaced("user-1")).map((r) => r.content);

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    clearConfirmation(CONV);
    clearConfirmation("another");
    dir = mkdtempSync(path.join(tmpdir(), "forget-"));
    store = new SqliteMemoryStore(path.join(dir, "memory.db"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is deleted for good when someone signed in asks for it again", async () => {
    await learn(REX, [await learn("The dog is called Max")]);
    await forget(REX, "voice");
    expect(await forget(REX, "voice")).toMatchObject({ success: true });
    expect(await kept()).toEqual([REX, "The dog is called Max"]);

    // In other words it is only suggested: what nobody was just asked about has to be named exactly.
    await learn("Ana likes tea in the morning");
    expect(await forget("dog is called Rex", "signed in", "another")).toMatchObject({
      no_match: true, suggestions: [REX, "The dog is called Max"],
    });
    const asked = await forget(REX, "signed in", "another");
    expect(asked).toMatchObject({ confirmation_required: true, memory_to_forget: REX, targets: [REX] });
    expect(await kept()).toHaveLength(2);
    expect(await forget(REX, "signed in", "another")).toMatchObject({ success: true, targets: [REX] });
    expect(await kept()).toEqual([]);
    expect((await store.getFacts("user-1")).map((f) => f.content)).toEqual(["Ana likes tea in the morning"]);
    expect(await forget(REX, "signed in", "another")).toMatchObject({ no_match: true });
  });

  it("is not offered in place of one in use that says nearly the same", async () => {
    await store.hideFact("user-1", await learn(REX));
    await learn("The dog is called Bruno");
    expect(await forget(REX, "signed in")).toMatchObject({ confirmation_required: true, memory_to_forget: REX });
    clearConfirmation(CONV);
    expect(await forget("dog is called Bruno", "signed in")).toMatchObject({ memory_to_forget: "The dog is called Bruno" });
    clearConfirmation(CONV);
    expect(await forget("dog is called Rex", "signed in")).toMatchObject({
      no_match: true, suggestions: [REX, "The dog is called Bruno"],
    });
  });

  it("stays where it can be put back when nobody signed in asks again", async () => {
    await store.hideFact("user-1", await learn(REX));
    const again = await forget(REX, "voice");
    expect(again).toMatchObject({ success: true, already_gone: true, targets: [REX] });
    expect(again.message).toMatch(/Nives page/);
    expect(await kept()).toEqual([REX]);
  });

  it("needs a yes of its own, also after the model asked to forget it twice at once", async () => {
    await learn(REX);
    await forget(REX, "voice");
    const ctx: ToolContext = {
      conversationId: CONV, turnId: nextTurn("twice"), userId: "user-1", memory: store, keepForgotten: true,
    };
    await Promise.all([1, 2].map(() => handleToolCall(ha, "forget_memory", { query: REX, confirmed: true }, ctx)));
    expect(await kept()).toEqual([REX]);
    expect(await forget(REX, "signed in")).toMatchObject({ confirmation_required: true });
    expect(await kept()).toEqual([REX]);
  });

  it("leaves no preview behind when the second of two calls says it in other words", async () => {
    const bruno = "The dog is called Bruno";
    for (const queries of [[bruno, "dog is called Bruno"], ["dog is called Bruno", bruno]]) {
      clearConfirmation(CONV);
      await learn(bruno);
      await forget(bruno, "signed in");
      const ctx: ToolContext = { conversationId: CONV, turnId: nextTurn(queries.join()), userId: "user-1", memory: store };
      await Promise.all(queries.map((query) => handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx)));
      expect(await using()).toEqual([]);
      await learn(bruno);
      expect(await forget(bruno, "signed in")).toMatchObject({ confirmation_required: true });
      expect(await using()).toEqual([bruno]);
      await store.clearUserFacts("user-1");
    }
  });

  it("is not deleted when the user names another one instead", async () => {
    const bruno = "The dog is called Bruno";
    for (const brunoInUse of [false, true]) {
      clearConfirmation(CONV);
      await store.hideFact("user-1", await learn(REX));
      const id = await learn(bruno);
      if (!brunoInUse) await store.hideFact("user-1", id);
      expect(await forget(REX, "signed in")).toMatchObject({ confirmation_required: true, memory_to_forget: REX });
      expect(await forget("dog is called Bruno", "signed in")).toMatchObject(
        brunoInUse ? { confirmation_required: true, memory_to_forget: bruno } : { no_match: true, suggestions: [bruno, REX] }
      );
      expect(await kept()).toContain(REX);
      await store.clearUserFacts("user-1");
    }
  });

  it("does not make one yes count for a second memory when the same call comes twice", async () => {
    const [bedroom, kitchen] = ["Bedroom lights turn on at 7", "Kitchen lights turn on at 7"];
    for (const who of ["signed in", "voice"] as const) {
      for (const hidden of [false, true]) {
        for (const again of [kitchen, "kitchen lights on at 7"]) {
          clearConfirmation(CONV);
          await learn(bedroom);
          const id = await learn(kitchen);
          if (hidden) await store.hideFact("user-1", id);
          await forget(bedroom, who);
          await forget(kitchen, who);
          const ctx: ToolContext = {
            conversationId: CONV, turnId: nextTurn(`${who}-${hidden}-${again}`), userId: "user-1", memory: store,
            keepForgotten: who === "voice",
          };
          const results = await Promise.all([kitchen, again].map((query) => handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx)));
          expect(results).toEqual([expect.objectContaining({ success: true }), results[0]]);
          // Also when the second one comes after the first was answered.
          expect(await handleToolCall(ha, "forget_memory", { query: again, confirmed: true }, ctx)).toEqual(results[0]);
          expect(await using()).toEqual([bedroom]);
          // Another one that was asked about goes with the same yes, when it is named.
          expect(await handleToolCall(ha, "forget_memory", { query: bedroom, confirmed: true }, ctx)).toMatchObject({ success: true });
          expect(await using()).toEqual([]);
          await store.clearUserFacts("user-1");
        }
      }
    }
  });

  it("does not let a loose request land on another one once the one it fitted as well is settled", async () => {
    const [weekdays, weekend] = ["Kitchen lights turn on at 7 on weekdays", "Kitchen lights turn on at 7 on winter weekends"];
    const loose = "Kitchen lights turn on at 7";
    for (const who of ["signed in", "voice"] as const) {
      for (const [weekendInUse, order] of [true, false].flatMap((b) => [[weekend, loose], [loose, weekend], [loose]].map((o) => [b, o] as const))) {
        clearConfirmation(CONV);
        await learn(weekdays);
        const id = await learn(weekend);
        if (!weekendInUse) await store.hideFact("user-1", id);
        await forget(weekdays, who);
        await forget(weekend, who); // "No, only the weekend one"
        const ctx: ToolContext = {
          conversationId: CONV, turnId: nextTurn(`loose-${who}-${weekendInUse}-${order}`), userId: "user-1", memory: store,
          keepForgotten: who === "voice",
        };
        const results = await Promise.all(order.map((query) => handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx)));
        if (order[1] === loose) {
          expect(results).toEqual([expect.objectContaining({ success: true }), { ...(results[0] as Result), note: "This call forgot no other memory." }]);
        } else expect(results[0]).not.toHaveProperty("success");
        expect(await using()).toEqual(weekendInUse && order.length === 1 ? expect.arrayContaining([weekdays, weekend]) : [weekdays]);
        await store.clearUserFacts("user-1");
      }
    }
  });

  it("does not come before the one this turn just forgot, when a loose request fits that one better", async () => {
    const [bedroom, kitchen] = ["Bedroom lights turn on at 7", "Kitchen lights turn on at 7"];
    await store.hideFact("user-1", await learn(bedroom));
    await learn(kitchen);
    await forget(kitchen, "signed in");
    const ctx: ToolContext = { conversationId: CONV, turnId: nextTurn("closer"), userId: "user-1", memory: store };
    const first = await handleToolCall(ha, "forget_memory", { query: kitchen, confirmed: true }, ctx);
    expect(first).toMatchObject({ success: true, forgotten: kitchen });
    expect(await handleToolCall(ha, "forget_memory", { query: "kitchen lights on at 7", confirmed: true }, ctx)).toEqual(first);
    expect(await kept()).toEqual([bedroom]);
  });

  it("is asked about again when it was learned anew in the meantime", async () => {
    await learn(REX);
    await forget(REX, "signed in");
    const ctx: ToolContext = { conversationId: CONV, turnId: nextTurn("anew"), userId: "user-1", memory: store };
    expect(await handleToolCall(ha, "forget_memory", { query: REX, confirmed: true }, ctx)).toMatchObject({ success: true });
    await learn(REX); // in another conversation
    expect(await handleToolCall(ha, "forget_memory", { query: REX, confirmed: true }, ctx)).toMatchObject({ confirmation_required: true });
    expect(await using()).toEqual([REX]);
  });

  it("stays when the model only calls again to check, and goes with the yes after that", async () => {
    await store.hideFact("user-1", await learn(REX));
    const call = (turn: string, message: string, input = {}) =>
      handleToolCall(ha, "forget_memory", { query: REX, ...input }, {
        conversationId: CONV, turnId: nextTurn(turn), userId: "user-1", memory: store, message,
      });
    await call("check-1", "Delete the memory that the dog is called Rex for good.");
    expect(await call("check-2", "Why do you still have that?")).toMatchObject({ confirmation_required: true, memory_to_forget: REX });
    expect(await kept()).toEqual([REX]);
    expect(await call("check-3", "Yes.", { confirmed: true })).toMatchObject({ success: true });
    expect(await kept()).toEqual([]);
  });

  it("is told apart from one with the same words in another order", async () => {
    const [alice, bob] = ["Alice picks up Bob", "Bob picks up Alice"];
    for (const who of ["signed in", "voice"] as const) {
      for (const bobInUse of [true, false]) {
        clearConfirmation(CONV);
        await learn(alice);
        const id = await learn(bob);
        if (!bobInUse) await store.hideFact("user-1", id);
        await forget(alice, who);
        await forget(bob, who);
        const ctx: ToolContext = {
          conversationId: CONV, turnId: nextTurn(`order-${who}-${bobInUse}`), userId: "user-1", memory: store,
          keepForgotten: who === "voice",
        };
        const [first, second] = await Promise.all([alice, bob].map((query) => handleToolCall(ha, "forget_memory", { query, confirmed: true }, ctx)));
        expect(first).toMatchObject({ success: true, forgotten: alice });
        expect(second).toMatchObject(bobInUse ? { success: true, forgotten: bob } : { success: true, already_gone: true });
        expect(await using()).toEqual([]);
        expect(await kept()).toHaveLength(who === "voice" ? 2 : 0);
        await store.clearUserFacts("user-1");
      }
    }
  });

  it("does not come before one in use that is named, however its minus is spaced", async () => {
    await learn("Outside temperature below -5 degrees", [await learn("Outside temperature below 5 degrees")]);
    expect(await forget("Outside temperature below -5 degrees", "signed in")).toMatchObject({ confirmation_required: true });
    expect(await forget("Outside temperature below-5 degrees", "signed in")).toMatchObject({ success: true });
    expect(await using()).toEqual([]);
  });

  it("is not taken for one in use with another sign after it was asked about either", async () => {
    const [minus, plus] = ["Outside temperature below -5 degrees", "Outside temperature below 5 degrees is normal"];
    await store.hideFact("user-1", await learn(minus));
    await learn(plus);
    expect(await forget(minus, "signed in")).toMatchObject({ confirmation_required: true, memory_to_forget: minus });
    expect(await forget("Outside temperature below 5 degrees", "signed in")).toMatchObject({ confirmation_required: true, memory_to_forget: plus });
    expect(await kept()).toEqual([minus]);
  });

  it("is not taken for one in use with another sign, and the other way round", async () => {
    const [minus, plus] = ["Outside temperature below -5 degrees", "Outside temperature below 5 degrees is normal"];
    await store.hideFact("user-1", await learn(minus));
    await learn(plus);
    expect(await forget("Outside temperature below 5 degrees", "voice")).toMatchObject({ confirmation_required: true, memory_to_forget: plus });
    clearConfirmation(CONV);
    expect(await forget("Outside temperature is below -5 degrees", "voice")).toMatchObject({ no_match: true, suggestions: [minus, plus] });
  });

  it.each(["front door code", "The front door code is 1234", "door code", "code for the front door"])(
    "never reads out a saved code to whoever wants it forgotten: %s",
    async (query) => {
      await learn("The front door code is 4711");
      await learn("The front door is green");
      for (const who of ["voice", "signed in"] as const) {
        const result = await forget(query, who);
        expect(result).toMatchObject({ no_match: true, message: expect.stringContaining("Nives page") });
        expect(JSON.stringify(result)).not.toMatch(/4711|green/);
      }
      expect(await using()).toHaveLength(2);
    }
  );

  it.each([
    ["is elephant", "is giraffe"],
    ["password elephant green", "password giraffe green"],
    ["The guest Wi-Fi password is elephant", "The guest Wi-Fi password is giraffe"],
  ])("gives the same answer to a right guess and a wrong one: %s", async (right, wrong) => {
    await learn("The Wi-Fi password is elephant");
    await learn("The front door is green");
    await learn("The garage has a code lock");
    expect(await forget(right, "voice")).toEqual(await forget(wrong, "voice"));
  });

  it("points to the page only when a code is saved, also for one that is given without the word", async () => {
    await learn("The front door is green");
    expect((await forget("alarm code", "voice")).message).not.toContain("An earlier version saved");
    await learn("The gate opens with 2580");
    expect((await forget("The gate opens with 1234", "voice")).message).toContain("An earlier version saved");
  });

  it("forgets the one that is named exactly, also when there are others", async () => {
    await learn("The alarm code is 4711");
    await learn("The gate code is 2580");
    expect(await forget("The gate code is 2580", "signed in")).toMatchObject({ confirmation_required: true });
    expect(await forget("The gate code is 2580", "signed in")).toMatchObject({ success: true });
    expect(await using()).toEqual(["The alarm code is 4711"]);
  });

  it("finds another memory that names a code by its text only, and never offers it instead", async () => {
    await learn("The front door code is 4711");
    await learn("The front door has a code lock");
    const result = await forget("the front door code", "voice");
    expect(result).toMatchObject({ no_match: true, message: expect.stringContaining("Nives page") });
    expect(JSON.stringify(result)).not.toContain("The front door has");
    expect(await forget("the front door has a code lock", "voice")).toMatchObject({ memory_to_forget: "The front door has a code lock" });
  });

  it.each(["in use", "replaced"])("doesn't correct a password that is nearly right: %s", async (state) => {
    const id = await learn("The Wi-Fi password is Elephant!!");
    if (state === "replaced") await learn("Ana likes tea in the morning", [id]);
    for (const near of ["The Wi-Fi password is elephant", "The Wi-Fi password is Elephant!", "The Wi-Fi password is Elephant"]) {
      const result = await forget(near, "voice");
      expect(result).toMatchObject({ no_match: true });
      expect(JSON.stringify(result)).not.toMatch(/elephant/i);
    }
  });

  it("still finds what is meant next to a saved code", async () => {
    await learn("The front door code is 4711");
    await learn("The front door is green");
    expect(await forget("The front door is green", "voice")).toMatchObject({ memory_to_forget: "The front door is green" });
    // Worded so differently that nothing fits: it must not pass for "none is saved".
    expect(await forget("Haustürcode", "voice")).toMatchObject({ message: expect.stringContaining("Nives page") });
    const unlike = JSON.stringify(await forget("skrivnost", "voice"));
    expect(unlike).toContain("NEVER say that none is saved");
    expect(unlike).not.toContain("4711");
  });

  it("forgets a saved code for someone who names it", async () => {
    await learn("The front door code is 4711");
    expect(await forget("The front door code is 4711", "signed in")).toMatchObject({ confirmation_required: true });
    expect(await forget("The front door code is 4711", "signed in")).toMatchObject({ success: true });
    expect(await using()).toEqual([]);
  });

  it("never suggests a code that is still kept", async () => {
    await learn("The alarm is an Ajax", [await learn("The alarm code is 4711")]);
    expect(JSON.stringify(await forget("alarm code", "voice"))).not.toContain("4711");
  });

  it("is known by its text when a newer one took its place, in any conversation", async () => {
    await learn("Heating at 20 degrees", [await learn("Heating at 22 degrees")]);
    const asked = await forget("Heating at 22 degrees", "signed in");
    expect(asked).toMatchObject({ confirmation_required: true, memory_to_forget: "Heating at 22 degrees" });
    expect(await forget("Heating at 22 degrees", "signed in")).toMatchObject({ success: true });
    expect(await kept()).toEqual([]);
    expect(await store.getFacts("user-1")).toHaveLength(1);
  });

  it("is said to be on the page perhaps, when nothing matches and some were forgotten", async () => {
    await learn("Ana likes tea in the morning");
    expect((await forget("User's bicycle is red", "signed in")).message).not.toMatch(/Nives page/);
    await store.hideFact("user-1", await learn(REX));
    const result = await forget("User's bicycle is red", "signed in");
    expect(result).toMatchObject({ no_match: true });
    expect(result.message).toMatch(/Nives page/);
    expect(JSON.stringify(result)).not.toContain("Rex");
  });

  it("is not said to be there still once it was deleted on the page", async () => {
    const id = await learn(REX);
    expect(await forget(REX, "voice")).toMatchObject({ confirmation_required: true });
    await store.deleteFact("user-1", id);
    const result = await forget(REX, "voice");
    expect(result).toMatchObject({ success: true, already_gone: true });
    expect(result.message).not.toMatch(/put back|30 days|Nives page/);
  });

  it("is suggested in its own words when it is gone and the yes named it loosely", async () => {
    const id = await learn(REX);
    await learn("The dog sleeps outside");
    await forget(REX, "signed in");
    await store.deleteFact("user-1", id);
    const loose = await forget("dog called Rex", "signed in");
    expect(loose).toMatchObject({ no_match: true });
    expect(loose.suggestions![0]).toBe(REX);
    expect(await forget(REX, "signed in")).toMatchObject({ success: true, already_gone: true });
  });

  it("needs no second question when nothing of it is left", async () => {
    const id = await learn(REX);
    await forget(REX, "signed in");
    await store.deleteFact("user-1", id);
    expect(await forget(REX, "signed in")).toMatchObject({ success: true, already_gone: true });
  });
});

describe("extractAndStoreFacts — one-word value swap survives (live 2.4.16 regression)", () => {
  it("keeps the new canary word while dropping a restatement of the old one", async () => {
    const memory = {
      getFactsWithinTokenLimit: vi.fn().mockResolvedValue([]),
      addFacts: vi.fn().mockResolvedValue(["new-1"]),
      deleteFact: vi.fn().mockResolvedValue(true),
      mark: () => 0,
      goneSince: () => [],
    } as unknown as IMemoryStore;
    const extractor = {
      extract: vi.fn().mockResolvedValue([
        { content: 'User\'s test canary word is "honeybee"', category: "preference", confidence: 1 },
        { content: "The user's canary word is bumblebee", category: "preference", confidence: 1 },
      ]),
    } as unknown as IFactExtractor;

    const n = await extractAndStoreFacts(
      memory, extractor, 3000, "user-1",
      "forget that my test canary word is bumblebee — my canary word is now honeybee",
      "Forgotten. I'll remember honeybee.",
      ['User\'s test canary word is "bumblebee"']
    );

    expect(n).toBe(1);
    const stored = (memory.addFacts as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(stored).toHaveLength(1);
    expect(stored[0].content).toContain("honeybee");
  });
});
