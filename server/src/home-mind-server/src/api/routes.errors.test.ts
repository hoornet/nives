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
    expect(answer).toContain("The AI provider returned an error (HTTP 400 invalid_prompt)");
    expect(logged()).toContain("HTTP 400 invalid_prompt: Not allowed");
    expect(answer + logged()).not.toMatch(/Fido|session=cookie/);
  });

  it.each(["/chat", "/chat/stream"])("%s: still says when the credit is used up", async (path) => {
    chat.mockRejectedValue(refusal(402));
    captureConsole();
    expect(await (await post(path)).text()).toContain('{"error":"usage_limit_reached"}');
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
        error: "The AI provider returned an error (HTTP 400 invalid_prompt). The server log has the details.",
      });
    }
    expect(logged()).toContain("TTS error: HTTP 400 invalid_prompt: Not allowed");
    expect(logged()).not.toMatch(/Fido|session=cookie/);
  });

  it("passes our own messages on", async () => {
    chat.mockRejectedValue(new Error("Your earlier memories have not been moved yet"));
    captureConsole();
    const response = await post("/chat");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Your earlier memories have not been moved yet" });
  });
});
