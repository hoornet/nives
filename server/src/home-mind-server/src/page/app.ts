/**
 * The memory page in Home Assistant's sidebar: what Nives remembers, to read,
 * correct and delete.
 *
 * A separate Express app on a port of its own (`PAGE_PORT`), opened only by the
 * add-on. It answers the Supervisor's address and nothing else, has none of the
 * API's routes, and decides whose memory a request may touch from the signed-in
 * user alone: never from the address or the body.
 *
 * The page runs on Home Assistant's own origin, and fact text was learned from
 * chat, so the page puts it on screen only as text (`textContent`) and the
 * content security policy allows no inline script. Every request that changes
 * something must carry the `X-Nives-Page` header, which a page on another site
 * can't send without the browser asking this server first; a correction also
 * comes as a JSON body.
 */

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { mountJsonBody } from "../api/json-body.js";
import { givesSecret } from "../llm/log-input.js";
import type { SqliteMemoryStore } from "../memory/sqlite-store.js";
import type { Fact } from "../memory/types.js";
import { fromSupervisor, viewerOf, type Viewer } from "./identity.js";

/** The longest fact the page accepts; learned ones are a sentence. */
export const MAX_FACT_LENGTH = 500;

const ASSETS = new URL("./assets/", import.meta.url);

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

export interface PageOptions {
  memory: SqliteMemoryStore;
  /** Whether the Supervisor's user headers can be trusted now. */
  trusted: () => Promise<boolean>;
  /** Give up on memories that could not be moved; see moveShodhMemories. */
  startFresh: () => Promise<boolean>;
  /** Tests only: accept requests from anywhere. */
  anyAddress?: boolean;
}

type Which = "household" | "mine";

interface PageRequest extends Request {
  viewer?: Viewer;
}

const ContentSchema = z.object({ content: z.string().trim().min(1).max(MAX_FACT_LENGTH) });

export function createPageApp({ memory, trusted, startFresh, anyAddress = false }: PageOptions): Express {
  const app = express();
  app.disable("x-powered-by");
  // Read at start, so a missing file fails here rather than on the first visit.
  const assets: Record<string, { type: string; body: Buffer }> = {
    "/": { type: "text/html; charset=utf-8", body: readFileSync(new URL("index.html", ASSETS)) },
    "/app.js": { type: "text/javascript; charset=utf-8", body: readFileSync(new URL("app.js", ASSETS)) },
    "/style.css": { type: "text/css; charset=utf-8", body: readFileSync(new URL("style.css", ASSETS)) },
  };

  app.use((req, res, next) => {
    if (!anyAddress && !fromSupervisor(req.socket.remoteAddress)) {
      res.status(403).end();
      return;
    }
    res.set({
      "Content-Security-Policy": CSP,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    });
    next();
  });

  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      // Paths hold fact ids at most, never text.
      console.log(`[page] ${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
  });

  app.get(Object.keys(assets), (req, res) => {
    // Express also routes "/APP.JS" and "/app.js/" here.
    const asset = assets[req.path];
    if (!asset) {
      res.status(404).end();
      return;
    }
    res.type(asset.type).send(asset.body);
  });

  // Who is asking, for everything under /api.
  app.use("/api", async (req: PageRequest, res, next) => {
    try {
      req.viewer = viewerOf(req.headersDistinct, await trusted());
    } catch {
      req.viewer = { admin: false, readOnly: true };
    }
    if (req.method !== "GET" && (req.get("x-nives-page") !== "1" || req.viewer.readOnly)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  });
  mountJsonBody(app, "8kb");

  /** The owner a request may touch, or null. Only ever from the viewer. */
  const ownerOf = (req: PageRequest, which: string): string | null => {
    const household = memory.household();
    if (!household) return null;
    if (which === "household") return household.userId;
    if (which === "mine") {
      const userId = req.viewer?.userId;
      if (!userId || household.sharedMemory || userId === household.userId) return null;
      return userId;
    }
    return null;
  };

  // A code, PIN or password saved before Nives stopped saving them: the page is
  // open to every Home Assistant user, so it shows that one is there, not what it says.
  const visible = (content: string): string | null => (givesSecret(content) ? null : content);
  const shown = (fact: Fact) => ({ id: fact.id, content: visible(fact.content), category: fact.category });

  app.get("/api/state", async (req: PageRequest, res) => {
    const viewer = req.viewer!;
    const base = {
      viewer: { name: viewer.name ?? null, admin: viewer.admin, readOnly: viewer.readOnly },
      household: memory.household() !== null,
    };
    if (memory.importPending) {
      res.json({ ...base, waiting: true, memories: [] });
      return;
    }
    const memories = [];
    for (const which of ["household", "mine"] as Which[]) {
      const owner = ownerOf(req, which);
      if (owner === null) continue;
      const facts = await memory.getFacts(owner);
      const replaced = await memory.getReplaced(owner); // the forgotten ones included
      if (which === "mine" && facts.length === 0 && replaced.length === 0) continue;
      memories.push({
        which,
        facts: facts.map((fact) => {
          // What it said before the last change, so that can be put back where it shows.
          // The list is the most recently replaced first.
          const before = replaced.find((r) => r.replacedById === fact.id);
          return {
            ...shown(fact),
            previous: before === undefined ? null : { id: before.id, content: visible(before.content) },
          };
        }),
        // Hidden because someone who wasn't signed in asked to forget it.
        forgotten: replaced
          .filter((r) => r.forgotten)
          .map((r) => ({
            id: r.id,
            content: visible(r.content),
            category: r.category,
            at: r.replacedAt.toISOString(),
          })),
        replaced: replaced.filter((r) => !r.forgotten).map((r) => ({
          id: r.id,
          content: visible(r.content),
          category: r.category,
          replacedAt: r.replacedAt.toISOString(),
          replacedBy: r.replacedBy === undefined ? null : { content: visible(r.replacedBy) },
        })),
      });
    }
    res.json({ ...base, waiting: false, memories });
  });

  /** Runs a change on the owner `:which` names, answering 404 when there is none. */
  const change =
    (run: (owner: string, req: PageRequest, res: Response) => Promise<void>) =>
    async (req: PageRequest, res: Response, next: NextFunction) => {
      try {
        if (memory.importPending) {
          res.status(409).json({ error: "waiting" });
          return;
        }
        const owner = ownerOf(req, req.params.which as string);
        if (owner === null) {
          res.status(404).json({ error: "not found" });
          return;
        }
        await run(owner, req, res);
      } catch (err) {
        next(err);
      }
    };

  app.put(
    "/api/memories/:which/facts/:id",
    change(async (owner, req, res) => {
      const parsed = ContentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "invalid" });
        return;
      }
      // The same promise as in conversation: no door, alarm or Wi-Fi codes, PINs or passwords.
      if (givesSecret(parsed.data.content)) {
        res.status(422).json({ error: "secret" });
        return;
      }
      const id = await memory.correctFact(owner, req.params.id as string, parsed.data.content);
      if (id === null) res.status(404).json({ error: "not found" });
      else res.json({ id });
    })
  );

  app.delete(
    "/api/memories/:which/facts/:id",
    change(async (owner, req, res) => {
      const deleted = await memory.deleteFact(owner, req.params.id as string);
      res.status(deleted ? 200 : 404).json(deleted ? { deleted: true } : { error: "not found" });
    })
  );

  app.post(
    "/api/memories/:which/replaced/:id/restore",
    change(async (owner, req, res) => {
      const id = req.params.id as string;
      // Delete one of those, but don't bring it back.
      const target = (await memory.getReplaced(owner)).find((r) => r.id === id);
      if (target && givesSecret(target.content)) {
        res.status(422).json({ error: "secret" });
        return;
      }
      const restored = await memory.restoreFact(owner, id);
      res.status(restored ? 200 : 409).json(restored ? { restored: true } : { error: "not restored" });
    })
  );

  app.delete(
    "/api/memories/:which/replaced/:id",
    change(async (owner, req, res) => {
      const id = req.params.id as string;
      if (await memory.deleteReplacedFact(owner, id)) res.json({ deleted: true });
      // In use again since the page was opened: put back or told again, by someone else.
      else if ((await memory.getFacts(owner)).some((fact) => fact.id === id)) res.status(409).json({ error: "in use" });
      else res.status(404).json({ error: "not found" });
    })
  );

  app.post("/api/start-fresh", async (req: PageRequest, res, next) => {
    try {
      if (!req.viewer!.admin) {
        res.status(403).json({ error: "admins only" });
        return;
      }
      res.status((await startFresh()) ? 200 : 409).json({});
    } catch (err) {
      next(err);
    }
  });

  app.use((_req, res) => {
    res.status(404).end();
  });

  // Says what failed, never with what: an error can quote a fact.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    console.error(`[page] Request failed: ${err instanceof Error ? err.name : "unknown error"}`);
    res.status(500).json({ error: "failed" });
  });

  return app;
}
