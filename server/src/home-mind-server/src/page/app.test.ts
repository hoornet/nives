import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { SqliteMemoryStore } from "../memory/sqlite-store.js";
import { createRouter } from "../api/routes.js";
import type { IChatEngine } from "../llm/interface.js";
import { createPageApp, type PageOptions } from "./app.js";
import { atLeast, fromSupervisor, SupervisorUnknown, supervisorCheck, viewerOf } from "./identity.js";

const ANA_ID = "a0".repeat(16);
const BOSS_ID = "b0".repeat(16);
const ANA = { "x-remote-user-id": ANA_ID, "x-remote-user-display-name": "Ana", "x-remote-user-groups": "system-users" };
const BOSS = { "x-remote-user-id": BOSS_ID, "x-remote-user-name": "boss", "x-remote-user-groups": "system-admin,system-users" };
const PAGE = { "X-Nives-Page": "1" };
const JSON_PAGE = { ...PAGE, "Content-Type": "application/json" };

describe("the memory page", () => {
  let dir: string;
  let memory: SqliteMemoryStore;
  let server: Server;
  let url: string;
  const startFresh = vi.fn<() => Promise<boolean>>();

  const serve = async (options: Partial<PageOptions> = {}) => {
    server?.close();
    const app = createPageApp({ memory, trusted: async () => true, startFresh, anyAddress: true, ...options });
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the page's own JSON, checked by the tests
  const state = async (headers: Record<string, string> = ANA): Promise<any> =>
    (await fetch(`${url}/api/state`, { headers })).json();
  const learn = async (userId: string, content: string, replaces?: string[]) =>
    (await memory.addFacts(userId, [{ content, category: "preference", replaces }]))[0];

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "memory-page-"));
    memory = new SqliteMemoryStore(path.join(dir, "memory.db"));
    startFresh.mockReset().mockResolvedValue(true);
    await serve();
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    memory.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers only the Supervisor", async () => {
    await serve({ anyAddress: false });
    expect((await fetch(`${url}/`)).status).toBe(403);
    expect((await fetch(`${url}/api/state`, { headers: ANA })).status).toBe(403);
  });

  it("serves the page with a strict content policy", async () => {
    const response = await fetch(`${url}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(response.headers.get("content-security-policy")).not.toContain("unsafe-inline");
    expect(await response.text()).toContain('src="app.js"');
    expect((await fetch(`${url}/app.js`)).headers.get("content-type")).toContain("javascript");
    expect((await fetch(`${url}/api/memory/default`)).status).toBe(404);
    expect((await fetch(`${url}/APP.JS`)).status).toBe(404);
    expect((await fetch(`${url}/app.js/`)).status).toBe(404);
  });

  it("waits for the integration to say which memory is the household's", async () => {
    await learn("default", "Ana likes tea");
    expect(await state()).toMatchObject({ household: false, memories: [] });
  });

  it("learns the household memory from the integration's own API", async () => {
    const api = express();
    api.use(express.json());
    api.use("/api", createRouter({} as IChatEngine, memory));
    const apiServer = api.listen(0, "127.0.0.1");
    await new Promise((resolve) => apiServer.once("listening", resolve));
    const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}/api/household`;
    const put = (body: unknown) =>
      fetch(apiUrl, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await put({ userId: "", sharedMemory: true })).status).toBe(400);
    expect((await put({ userId: "home", sharedMemory: true })).status).toBe(200);
    await new Promise((resolve) => apiServer.close(resolve));
    expect(memory.household()).toEqual({ userId: "home", sharedMemory: true });
  });

  describe("with shared memory", () => {
    beforeEach(() => memory.setHousehold({ userId: "default", sharedMemory: true }));

    it("shows everyone the household memory, and nobody anyone else's", async () => {
      await learn("default", "The dog is called Rex");
      await learn(ANA_ID, "Ana's own note");
      await learn("someone-else", "Not for Ana");
      const shown = await state();
      expect(shown.memories).toEqual([
        { which: "household", facts: [expect.objectContaining({ content: "The dog is called Rex" })], forgotten: [], replaced: [] },
      ]);
      expect(JSON.stringify(shown)).not.toContain("Not for Ana");
      expect(JSON.stringify(shown)).not.toContain("Ana's own note");
      expect(shown.viewer).toEqual({ name: "Ana", admin: false, readOnly: false });
    });

    it("won't turn a memory into a code", async () => {
      const gate = await learn("default", "The garden gate has a keypad");
      const put = await fetch(`${url}/api/memories/household/facts/${gate}`, {
        method: "PUT",
        headers: { ...JSON_PAGE, ...ANA },
        body: JSON.stringify({ content: "The garden gate code is 2580" }),
      });
      expect(put.status).toBe(422);
      const [household] = (await state()).memories;
      expect(household.facts.map((f: { content: string }) => f.content)).toEqual(["The garden gate has a keypad"]);
    });

    it("offers the wording just before, after more than one correction", async () => {
      const thirty = await learn("default", "Heating at 30 degrees");
      const correct = async (id: string, content: string) =>
        (await (
          await fetch(`${url}/api/memories/household/facts/${id}`, {
            method: "PUT",
            headers: { ...JSON_PAGE, ...ANA },
            body: JSON.stringify({ content }),
          })
        ).json()) as { id: string };
      const forty = await correct(thirty!, "Heating at 40 degrees");
      await correct(forty.id, "Heating at 50 degrees");
      const [household] = (await state()).memories;
      expect(household.facts).toEqual([
        expect.objectContaining({ content: "Heating at 50 degrees", previous: { id: forty.id, content: "Heating at 40 degrees" } }),
      ]);
    });

    it("shows that a code was saved before, not what it is, and won't put one back", async () => {
      const code = await learn("default", "The alarm code is 4711");
      await learn("default", "The alarm is the Ajax one", [code!]);
      const older = await learn("default", "The door code is 2580");
      const [household] = (await state()).memories;
      expect(JSON.stringify(household)).not.toMatch(/4711|2580/);
      expect(household.facts).toContainEqual({ id: older, content: null, category: "preference", previous: null });
      // The fact that replaced a code says one was there before, not what it was.
      expect(household.facts).toContainEqual(
        expect.objectContaining({ content: "The alarm is the Ajax one", previous: { id: code, content: null } })
      );
      expect(household.replaced).toEqual([
        expect.objectContaining({ id: code, content: null, replacedBy: { content: "The alarm is the Ajax one" } }),
      ]);

      const restore = await fetch(`${url}/api/memories/household/replaced/${code}/restore`, {
        method: "POST",
        headers: { ...PAGE, ...ANA },
      });
      expect(restore.status).toBe(422);
      const remove = await fetch(`${url}/api/memories/household/replaced/${code}`, {
        method: "DELETE",
        headers: { ...PAGE, ...ANA },
      });
      expect(remove.status).toBe(200);
      const forget = await fetch(`${url}/api/memories/household/facts/${older}`, {
        method: "DELETE",
        headers: { ...PAGE, ...ANA },
      });
      expect(forget.status).toBe(200);
      expect(await memory.getFacts("default")).toEqual([expect.objectContaining({ content: "The alarm is the Ajax one" })]);
    });

    it("is read-only for everyone while it can't tell who is looking", async () => {
      const rex = await learn("default", "The dog is called Rex");
      await serve({ trusted: () => Promise.reject(new SupervisorUnknown()) });
      expect((await state(BOSS)).viewer).toEqual({ name: null, admin: false, readOnly: true });
      const response = await fetch(`${url}/api/memories/household/facts/${rex}`, {
        method: "DELETE",
        headers: { ...PAGE, ...BOSS },
      });
      expect(response.status).toBe(403);
    });

    it("lets a read-only user look but not change anything", async () => {
      const rex = await learn("default", "The dog is called Rex");
      const reader = { ...ANA, "x-remote-user-groups": "system-read-only" };
      expect((await state(reader)).viewer.readOnly).toBe(true);
      const response = await fetch(`${url}/api/memories/household/facts/${rex}`, {
        method: "DELETE",
        headers: { ...PAGE, ...reader },
      });
      expect(response.status).toBe(403);
      expect(await memory.getFacts("default")).toHaveLength(1);
    });

    it("doesn't make an administrator of someone whose groups header came twice", async () => {
      memory.importPending = true;
      const status = await new Promise<number>((resolve, reject) => {
        const req = request(`${url}/api/start-fresh`, {
          method: "POST",
          headers: { ...PAGE, ...ANA, "x-remote-user-groups": ["system-admin", "system-users"] },
        });
        req.on("response", (res) => {
          res.resume();
          resolve(res.statusCode!);
        });
        req.on("error", reject);
        req.end();
      });
      memory.importPending = false;
      expect(status).toBe(403);
      expect(startFresh).not.toHaveBeenCalled();
    });

    it("corrects, forgets, puts back and deletes household facts", async () => {
      const rex = await learn("default", "The dog is called Rex");
      const put = await fetch(`${url}/api/memories/household/facts/${rex}`, {
        method: "PUT",
        headers: { ...JSON_PAGE, ...ANA },
        body: JSON.stringify({ content: "  The dog is called Max " }),
      });
      expect(put.status).toBe(200);
      let [household] = (await state()).memories;
      expect(household.facts.map((f: { content: string }) => f.content)).toEqual(["The dog is called Max"]);
      expect(household.replaced).toEqual([expect.objectContaining({ id: rex, replacedBy: { content: "The dog is called Max" } })]);
      // The corrected fact shows what it said before, so that can be put back from there.
      expect(household.facts[0].previous).toEqual({ id: rex, content: "The dog is called Rex" });

      const restore = await fetch(`${url}/api/memories/household/replaced/${rex}/restore`, {
        method: "POST",
        headers: { ...PAGE, ...ANA },
      });
      expect(restore.status).toBe(200);
      [household] = (await state()).memories;
      expect(household.facts.map((f: { content: string }) => f.content)).toEqual(["The dog is called Rex"]);
      const max = household.replaced[0].id;
      expect(household.facts[0].previous).toEqual({ id: max, content: "The dog is called Max" });

      expect(
        (await fetch(`${url}/api/memories/household/replaced/${max}`, { method: "DELETE", headers: { ...PAGE, ...ANA } }))
          .status
      ).toBe(200);
      expect(
        (await fetch(`${url}/api/memories/household/facts/${rex}`, { method: "DELETE", headers: { ...PAGE, ...ANA } }))
          .status
      ).toBe(200);
      expect((await state()).memories[0]).toEqual({ which: "household", facts: [], forgotten: [], replaced: [] });
      expect(
        (await fetch(`${url}/api/memories/household/facts/${rex}`, { method: "DELETE", headers: { ...PAGE, ...ANA } }))
          .status
      ).toBe(404);
    });

    it("lists what was forgotten apart from what was replaced, and puts it back or deletes it", async () => {
      const twenty = await learn("default", "Heating at 20 degrees");
      const rex = await learn("default", "The dog is called Rex", [twenty!]);
      const tea = await learn("default", "Ana likes tea");
      await memory.hideFact("default", rex!);
      await memory.hideFact("default", tea!);
      const change = (method: string, path: string) =>
        fetch(`${url}/api/memories/household/replaced/${path}`, { method, headers: { ...PAGE, ...ANA } });

      let [household] = (await state()).memories;
      expect(household.facts).toEqual([]);
      expect(household.forgotten).toEqual([
        { id: tea, content: "Ana likes tea", category: "preference", at: expect.stringMatching(/^\d{4}-.*Z$/) },
        expect.objectContaining({ id: rex, content: "The dog is called Rex" }),
      ]);
      expect(household.replaced).toEqual([expect.objectContaining({ id: twenty, replacedBy: null })]);

      expect((await change("POST", `${rex}/restore`)).status).toBe(200);
      expect((await change("DELETE", tea!)).status).toBe(200);
      [household] = (await state()).memories;
      expect(household.facts).toEqual([
        expect.objectContaining({ id: rex, previous: { id: twenty, content: "Heating at 20 degrees" } }),
      ]);
      expect(household.forgotten).toEqual([]);
    });

    it("does what was asked when the page shown is out of date, or says that it didn't", async () => {
      const twenty = await learn("default", "Heating at 20 degrees");
      const rex = await learn("default", "The dog is called Rex", [twenty!]);
      const remove = (path: string) =>
        fetch(`${url}/api/memories/household/${path}`, { method: "DELETE", headers: { ...PAGE, ...ANA } });

      // Forgotten by voice after the page was opened: it goes for good all the same.
      await memory.hideFact("default", rex!);
      expect((await remove(`facts/${rex}`)).status).toBe(200);
      expect(await memory.getReplaced("default")).toEqual([]);

      // Put back meanwhile: in use again, so "Delete now" doesn't take it away.
      const tea = await learn("default", "Ana likes tea");
      await memory.hideFact("default", tea!);
      await memory.restoreFact("default", tea!);
      const refused = await remove(`replaced/${tea}`);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: "in use" });
      expect(await memory.getFacts("default")).toHaveLength(1);
      expect((await remove("replaced/nothing")).status).toBe(404);
    });

    it("refuses changes without its own header, and bodies that aren't plain text facts", async () => {
      const id = await learn("default", "The dog is called Rex");
      expect((await fetch(`${url}/api/memories/household/facts/${id}`, { method: "DELETE", headers: ANA })).status).toBe(403);
      const tooLong = await fetch(`${url}/api/memories/household/facts/${id}`, {
        method: "PUT",
        headers: { ...JSON_PAGE, ...ANA },
        body: JSON.stringify({ content: "x".repeat(501) }),
      });
      expect(tooLong.status).toBe(400);
      const form = await fetch(`${url}/api/memories/household/facts/${id}`, {
        method: "PUT",
        headers: { ...PAGE, ...ANA, "Content-Type": "application/x-www-form-urlencoded" },
        body: "content=hacked",
      });
      expect(form.status).toBe(400);
      expect((await memory.getFacts("default")).map((f) => f.content)).toEqual(["The dog is called Rex"]);
    });

    it("has no personal memory to show or change while memory is shared", async () => {
      const own = await learn(ANA_ID, "Ana's own note");
      const response = await fetch(`${url}/api/memories/mine/facts/${own}`, {
        method: "DELETE",
        headers: { ...PAGE, ...ANA },
      });
      expect(response.status).toBe(404);
      expect(await memory.getFacts(ANA_ID)).toHaveLength(1);
    });

    it("can't reach another memory's fact through the household's", async () => {
      const other = await learn("someone-else", "Not for Ana");
      const response = await fetch(`${url}/api/memories/household/facts/${other}`, {
        method: "DELETE",
        headers: { ...PAGE, ...ANA },
      });
      expect(response.status).toBe(404);
      expect(await memory.getFacts("someone-else")).toHaveLength(1);
    });
  });

  describe("with a memory per person", () => {
    beforeEach(() => memory.setHousehold({ userId: "default", sharedMemory: false }));

    it("shows each person their own memory beside the household's", async () => {
      await learn("default", "The dog is called Rex");
      await learn(ANA_ID, "Ana's own note");
      await learn(BOSS_ID, "The boss's own note");
      const forAna = await state(ANA);
      expect(forAna.memories.map((m: { which: string }) => m.which)).toEqual(["household", "mine"]);
      expect(JSON.stringify(forAna)).toContain("Ana's own note");
      expect(JSON.stringify(forAna)).not.toContain("The boss's own note");
      expect(JSON.stringify(await state(BOSS))).not.toContain("Ana's own note");
    });

    it("lets nobody change another person's facts", async () => {
      const own = await learn(ANA_ID, "Ana's own note");
      const byBoss = await fetch(`${url}/api/memories/mine/facts/${own}`, {
        method: "DELETE",
        headers: { ...PAGE, ...BOSS },
      });
      expect(byBoss.status).toBe(404);
      const byAna = await fetch(`${url}/api/memories/mine/facts/${own}`, { method: "DELETE", headers: { ...PAGE, ...ANA } });
      expect(byAna.status).toBe(200);
    });

    it("shows only the household memory when nobody is named or the Supervisor can't be trusted", async () => {
      await learn(ANA_ID, "Ana's own note");
      expect((await state({})).memories.map((m: { which: string }) => m.which)).toEqual(["household"]);
      await serve({ trusted: async () => false });
      const shown = await state(ANA);
      expect(shown.memories.map((m: { which: string }) => m.which)).toEqual(["household"]);
      expect(shown.viewer).toEqual({ name: null, admin: false, readOnly: false });
    });
  });

  describe("while the earlier memories wait to be moved", () => {
    beforeEach(() => {
      memory.setHousehold({ userId: "default", sharedMemory: true });
      memory.importPending = true;
    });

    it("says so instead of failing", async () => {
      expect(await state()).toMatchObject({ waiting: true, memories: [] });
      const response = await fetch(`${url}/api/memories/household/facts/x`, {
        method: "DELETE",
        headers: { ...PAGE, ...ANA },
      });
      expect(response.status).toBe(409);
    });

    it("lets only an administrator start fresh", async () => {
      const byAna = await fetch(`${url}/api/start-fresh`, { method: "POST", headers: { ...PAGE, ...ANA } });
      expect(byAna.status).toBe(403);
      expect(startFresh).not.toHaveBeenCalled();
      const byBoss = await fetch(`${url}/api/start-fresh`, { method: "POST", headers: { ...PAGE, ...BOSS } });
      expect(byBoss.status).toBe(200);
      expect(startFresh).toHaveBeenCalledOnce();
    });

    it("lets nobody start fresh when the Supervisor can't be trusted", async () => {
      await serve({ trusted: async () => false });
      const response = await fetch(`${url}/api/start-fresh`, { method: "POST", headers: { ...PAGE, ...BOSS } });
      expect(response.status).toBe(403);
    });
  });

  it("never logs fact text when something fails", async () => {
    memory.setHousehold({ userId: "default", sharedMemory: true });
    const id = await learn("default", "The dog is called Rex");
    vi.spyOn(memory, "correctFact").mockRejectedValue(new Error("constraint failed: The dog is called Max"));
    const logged: string[] = [];
    const spies = (["log", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.join(" ")))
    );
    const response = await fetch(`${url}/api/memories/household/facts/${id}`, {
      method: "PUT",
      headers: { ...JSON_PAGE, ...ANA },
      body: JSON.stringify({ content: "The dog is called Max" }),
    });
    spies.forEach((spy) => spy.mockRestore());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("Max");
    expect(logged.join("\n")).not.toMatch(/Rex|Max/);
  });
});

describe("who opened the page", () => {
  it("knows the Supervisor's address, also as IPv6", () => {
    expect(fromSupervisor("172.30.32.2")).toBe(true);
    expect(fromSupervisor("::ffff:172.30.32.2")).toBe(true);
    expect(fromSupervisor("172.30.32.1")).toBe(false);
    expect(fromSupervisor("172.30.32.22")).toBe(false);
    expect(fromSupervisor(undefined)).toBe(false);
  });

  it("reads the user and whether they are an administrator", () => {
    const once = (headers: Record<string, string>) =>
      Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, [v]]));
    expect(viewerOf(once(BOSS), true)).toEqual({ userId: BOSS_ID, name: "boss", admin: true, readOnly: false });
    expect(viewerOf(once(ANA), true)).toEqual({ userId: ANA_ID, name: "Ana", admin: false, readOnly: false });
    expect(viewerOf(once({ "x-remote-user-groups": "system-admin" }), true)).toEqual({ admin: false, readOnly: true });
    expect(viewerOf(once(BOSS), false)).toEqual({ admin: false, readOnly: false });
    expect(viewerOf(once({ ...BOSS, "x-remote-user-groups": "system-adminx" }), true).admin).toBe(false);
  });

  it("trusts no header that came twice, and no id that isn't Home Assistant's", () => {
    const ana = Object.fromEntries(Object.entries(ANA).map(([k, v]) => [k, [v]]));
    const twiceGroups = { ...ana, "x-remote-user-groups": ["system-admin", "system-users"] };
    expect(viewerOf(twiceGroups, true)).toMatchObject({ admin: false, readOnly: true });
    expect(viewerOf({ ...ana, "x-remote-user-id": [BOSS_ID, ANA_ID] }, true)).toEqual({ admin: false, readOnly: true });
    expect(viewerOf({ ...ana, "x-remote-user-id": ["../default"] }, true)).toEqual({ admin: false, readOnly: true });
    expect(viewerOf({ ...ana, "x-remote-user-groups": ["system-read-only"] }, true)).toMatchObject({
      userId: ANA_ID,
      readOnly: true,
    });
  });

  it("compares Supervisor versions", () => {
    expect(atLeast("2026.10.4", "2026.10.4")).toBe(true);
    expect(atLeast("2026.12.4", "2026.10.4")).toBe(true);
    expect(atLeast("2027.1.0", "2026.10.4")).toBe(true);
    expect(atLeast("2026.10.3", "2026.10.4")).toBe(false);
    expect(atLeast("2026.9.10", "2026.10.4")).toBe(false);
    expect(atLeast("dev", "2026.10.4")).toBe(false);
  });

  it("asks the Supervisor again later while it is too old, and stops once it isn't", async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(console, "log").mockImplementation(() => {});
    const version = vi.fn<() => Promise<string | null>>().mockResolvedValue("2026.10.3");
    const trusted = supervisorCheck(version);
    expect(await trusted()).toBe(false);
    expect(await trusted()).toBe(false);
    expect(version).toHaveBeenCalledTimes(1);
    vi.setSystemTime(11 * 60 * 1000);
    version.mockResolvedValue("2026.12.4");
    expect(await trusted()).toBe(true);
    vi.setSystemTime(60 * 60 * 1000);
    expect(await trusted()).toBe(true);
    expect(version).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not trust a Supervisor it can't ask, and asks again soon", async () => {
    vi.useFakeTimers({ now: 0 });
    const version = vi.fn<() => Promise<string | null>>().mockRejectedValue(new Error("down"));
    const trusted = supervisorCheck(version);
    await expect(trusted()).rejects.toBeInstanceOf(SupervisorUnknown);
    await expect(trusted()).rejects.toBeInstanceOf(SupervisorUnknown);
    expect(version).toHaveBeenCalledTimes(1);
    version.mockResolvedValue(null);
    vi.setSystemTime(31 * 1000);
    await expect(trusted()).rejects.toBeInstanceOf(SupervisorUnknown);
    version.mockResolvedValue("2026.12.4");
    vi.setSystemTime(62 * 1000);
    expect(await trusted()).toBe(true);
    expect(version).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
