import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import OpenAI from "openai";
import { createRouter } from "./routes.js";
import { captureConsole } from "../test-console.js";
import type { IChatEngine } from "../llm/interface.js";
import type { IMemoryStore } from "../memory/interface.js";
import type { ISttService } from "../stt/stt-service.js";
import type { ITtsService } from "../tts/tts-service.js";

describe("a request the provider refuses", () => {
  const chat = vi.fn();
  const synthesize = vi.fn();
  const transcribe = vi.fn();
  let server: Server;
  let url: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    const stt = { transcribe } as unknown as ISttService;
    const tts = { synthesize } as unknown as ITtsService;
    app.use(
      "/api",
      createRouter({ chat } as unknown as IChatEngine, {} as IMemoryStore, "0", undefined, undefined, stt, tts)
    );
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));
  afterEach(() => vi.restoreAllMocks());

  const refusal = (status: number) =>
    OpenAI.APIError.generate(
      status,
      { error: { message: "Not allowed", code: "invalid_prompt", metadata: { flagged_input: "my dog Fido" } } },
      undefined,
      new Headers({ "set-cookie": "session=cookie" })
    );
  const post = (path: string) =>
    fetch(url + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "My dog is Fido" }),
    });

  it.each(["/chat", "/chat/stream"])("%s: the kind of error for the caller, the cause in the log", async (path) => {
    chat.mockRejectedValue(refusal(400));
    const logged = captureConsole();
    const answer = await (await post(path)).text();
    const told = "The AI provider returned an error (HTTP 400). The server log has the details.";
    expect(JSON.parse(answer.replace(/^event: error\ndata: /, ""))).toEqual({ error: told, userMessage: told });
    expect(logged()).toContain("HTTP 400 invalid_prompt: Not allowed");
    expect(answer + logged()).not.toMatch(/Fido|session=cookie/);
  });

  it.each(["/chat", "/chat/stream"])("%s: still says when the credit is used up", async (path) => {
    chat.mockRejectedValue(refusal(402));
    captureConsole();
    const response = await post(path);
    const answer = await response.text();
    if (path === "/chat") {
      expect(response.status).toBe(402);
      expect(JSON.parse(answer)).toEqual({ error: "usage_limit_reached" });
    } else {
      expect(answer).toBe('event: error\ndata: {"error":"usage_limit_reached"}\n\n');
    }
  });

  it("the same when it was to speak or transcribe", async () => {
    synthesize.mockRejectedValue(refusal(400));
    transcribe.mockRejectedValue(refusal(400));
    const logged = captureConsole();
    const spoken = await fetch(`${url}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "My dog is Fido" }),
    });
    const form = new FormData();
    form.append("audio", new Blob(["x"], { type: "audio/wav" }), "speech.wav");
    const heard = await fetch(`${url}/stt`, { method: "POST", body: form });
    for (const response of [spoken, heard]) {
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: "The AI provider returned an error (HTTP 400). The server log has the details.",
      });
    }
    expect(logged()).toContain("TTS error: HTTP 400 invalid_prompt: Not allowed");
    expect(logged()).not.toMatch(/Fido|session=cookie/);
  });

  it("also when the provider says so in the middle of a stream", async () => {
    chat.mockRejectedValue(new OpenAI.APIError(undefined, { message: "no credit", code: 402 }, undefined, new Headers()));
    captureConsole();
    expect((await post("/chat")).status).toBe(402);
  });

  it("passes our own messages on", async () => {
    chat.mockRejectedValue(new Error("Your earlier memories have not been moved yet"));
    captureConsole();
    const response = await post("/chat");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Your earlier memories have not been moved yet" });
  });
});
