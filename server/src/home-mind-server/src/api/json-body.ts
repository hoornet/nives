import express, { type ErrorRequestHandler, type Express } from "express";

/**
 * Options for the JSON parser in front of the whole API.
 *
 * The parser runs before the token check (index.ts), so whatever it does to a
 * body, anyone who can reach the port can make it do. Left at its default,
 * body-parser decompresses gzip, deflate and Brotli bodies, which put Node's
 * decoders in front of the token: CVE-2026-111497, a Brotli decoder flaw fixed
 * in Node 22.23.4, was reachable that way with no token at all. The Home
 * Assistant integration posts plain JSON, and so does every client that goes
 * through Home Assistant, so `inflate: false` refuses a compressed body with
 * 415 before any decoder sees it.
 *
 * 20mb so base64-encoded camera snapshots (images on /api/chat) aren't rejected
 * by the 100kb default. Aligns with the 25mb multer limit used for audio uploads.
 */
export const JSON_BODY_OPTIONS = { limit: "20mb", inflate: false } as const;

/**
 * Answers a request whose body the JSON parser refused.
 *
 * Without it the error reaches Express's default handler, which since Express
 * 5.3 logs the whole error object, and body-parser puts the raw body on it. One
 * malformed request, before the token check, would copy whatever was said into
 * the log. Only the status and body-parser's own name for the problem are
 * logged: the error's message can quote the body as well.
 */
const jsonBodyErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err?.status >= 400 && err?.status < 600 ? err.status : 500;
  console.warn(`Refused a request body: ${status} ${err?.type ?? "unknown"}`);
  res.status(status).json({ error: "The request body could not be read as JSON" });
};

/** Mounts the JSON parser and, right behind it, the handler for what it refuses. */
export function mountJsonBody(app: Express, limit: string = JSON_BODY_OPTIONS.limit): void {
  app.use(express.json({ ...JSON_BODY_OPTIONS, limit }));
  app.use(jsonBodyErrorHandler);
}
