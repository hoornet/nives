import { describe, it, expect, vi } from "vitest";
import { OpenAITtsService } from "./tts-service.js";

// The audio format has to be asked for by name. OpenAI's own API defaults to
// MP3, but an OpenAI-compatible endpoint need not — the one behind the add-on's
// Slovene voices defaults to raw PCM. Left unset, /api/tts serves PCM bytes as
// audio/mpeg and every caller, the HA text-to-speech entity included, plays
// noise. Nothing else in the stack can detect that, so it is pinned here.

describe("OpenAITtsService", () => {
  function serviceWithSpy() {
    const create = vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }));
    const svc = new OpenAITtsService("k", "some/model", "some-voice", "https://example.invalid/v1");
    (svc as unknown as { client: { audio: { speech: { create: typeof create } } } }).client = {
      audio: { speech: { create } },
    };
    return { svc, create };
  }

  it("always asks for mp3", async () => {
    const { svc, create } = serviceWithSpy();
    await svc.synthesize("Dober dan.");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ response_format: "mp3" })
    );
  });

  it("passes the configured model and voice through unchanged", async () => {
    const { svc, create } = serviceWithSpy();
    await svc.synthesize("Dober dan.");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ model: "some/model", voice: "some-voice", input: "Dober dan." })
    );
  });

  it("spells whole numbers and initialisms out on the way to the voice", async () => {
    // The reply the user sees keeps its digits and its "PM2,5"; only what the voice receives changes.
    const create = vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }));
    const svc = new OpenAITtsService("k", "m", "v", "https://example.invalid/v1", "sl");
    (svc as unknown as { client: { audio: { speech: { create: typeof create } } } }).client = {
      audio: { speech: { create } },
    };
    await svc.synthesize("VOC je 156 enot, PM2,5 pa 8,6 mikrograma.");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ input: "ve o ce je sto šestinpetdeset enot, pe em 2,5 pa 8,6 mikrograma." })
    );
  });

  it("leaves the text alone when the voice is not Slovene", async () => {
    const create = vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }));
    const svc = new OpenAITtsService("k", "m", "v", "https://example.invalid/v1", "en");
    (svc as unknown as { client: { audio: { speech: { create: typeof create } } } }).client = {
      audio: { speech: { create } },
    };
    await svc.synthesize("156 units");
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ input: "156 units" }));
  });

  describe("with an ElevenLabs voice", () => {
    function elevenLabs(language?: string, model = "elevenlabs/eleven-v4") {
      const create = vi.fn(async (_body: Record<string, unknown>) => ({ arrayBuffer: async () => new ArrayBuffer(8) }));
      const svc = new OpenAITtsService("k", model, "OZ0L6eISlOejga3XjDFt", "https://example.invalid/v1", language);
      (svc as unknown as { client: { audio: { speech: { create: typeof create } } } }).client = {
        audio: { speech: { create } },
      };
      return { svc, create };
    }

    it("sends the written reply untouched, pins the language and gives a Slovene sentence to read on from", async () => {
      // ElevenLabs reads "156 enot" and "PM2,5" correctly as written, and letter names make it worse;
      // what it needs instead is nested the way OpenRouter forwards it. The voice is a raw ID.
      const { svc, create } = elevenLabs("sl");
      await svc.synthesize("VOC je 156 enot, PM2,5 pa 8,6 mikrograma.");
      expect(create.mock.calls[0][0]).toEqual({
        model: "elevenlabs/eleven-v4",
        voice: "OZ0L6eISlOejga3XjDFt",
        input: "VOC je 156 enot, PM2,5 pa 8,6 mikrograma.",
        response_format: "mp3",
        provider: {
          options: {
            elevenlabs: {
              language_code: "sl",
              previous_text: "Dober dan, tukaj Nives. Z veseljem vam povem, kaj se dogaja v vaši hiši.",
            },
          },
        },
      });
    });

    it("names the language without its region, which ElevenLabs refuses", async () => {
      const { svc, create } = elevenLabs("sl");
      await svc.synthesize("Dober dan.", "sl-SI");
      expect(create.mock.calls[0][0]).toMatchObject({
        provider: { options: { elevenlabs: { language_code: "sl", previous_text: expect.any(String) } } },
      });
    });

    it("keeps the Slovene sentence away from other languages", async () => {
      const { svc, create } = elevenLabs("en-GB");
      await svc.synthesize("Good morning.");
      expect(create.mock.calls[0][0].provider).toEqual({ options: { elevenlabs: { language_code: "en" } } });
    });

    it("keeps it away from the models that refuse it", async () => {
      const { svc, create } = elevenLabs("sl", "elevenlabs/eleven-v3");
      await svc.synthesize("Dober dan.");
      expect(create.mock.calls[0][0].provider).toEqual({ options: { elevenlabs: { language_code: "sl" } } });
    });

    it("gives \"Ugasnila\" in phonetic script where it starts a sentence, and only there", async () => {
      // With the Slovene sentence in front, the voice puts the stress of this one word on the "a".
      const { svc, create } = elevenLabs("sl");
      await svc.synthesize("Ugasnila sem luč v spalnici.");
      await svc.synthesize("V redu. Ugasnila sem luč, v kuhinji pa sem jo ugasnila že prej.");
      expect(create.mock.calls.map(([body]) => body.input)).toEqual([
        "/uɡasˈniːla/ sem luč v spalnici.",
        "V redu. /uɡasˈniːla/ sem luč, v kuhinji pa sem jo ugasnila že prej.",
      ]);
    });

    it.each([
      ["another model", "elevenlabs/eleven-v3", "sl"],
      ["another language", "elevenlabs/eleven-v4", "hr"],
      ["an unknown language", "elevenlabs/eleven-v4", undefined],
      ["a Microsoft voice", "microsoft/mai-voice-2.1", "sl"],
    ])("writes the word as usual for %s", async (_name, model, language) => {
      const { svc, create } = elevenLabs(language, model);
      await svc.synthesize("Ugasnila sem luč v spalnici.");
      expect(create.mock.calls[0][0].input).toBe("Ugasnila sem luč v spalnici.");
    });

    it("sends no options when the language isn't known", async () => {
      const { svc, create } = elevenLabs();
      await svc.synthesize("Dober dan.");
      expect(create.mock.calls[0][0]).not.toHaveProperty("provider");
    });
  });

  it("sends no provider options to a voice that does not take them", async () => {
    const create = vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }));
    const svc = new OpenAITtsService("k", "microsoft/mai-voice-2.1", "sl-SI-PetraNeural", "https://example.invalid/v1", "sl");
    (svc as unknown as { client: { audio: { speech: { create: typeof create } } } }).client = {
      audio: { speech: { create } },
    };
    await svc.synthesize("Dober dan.");
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ provider: expect.anything() }));
  });

  it("returns the audio as a Buffer", async () => {
    const { svc } = serviceWithSpy();
    expect(Buffer.isBuffer(await svc.synthesize("Dober dan."))).toBe(true);
  });
});
