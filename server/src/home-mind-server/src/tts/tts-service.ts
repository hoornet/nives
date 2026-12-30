/**
 * Text-to-speech service.
 * Currently only the OpenAI TTS API is supported.
 * When TTS_PROVIDER is not set (or "none"), the service is disabled
 * and the /api/tts endpoint returns 501.
 */

import OpenAI from "openai";
import type { Config } from "../config.js";
import { spellNumbersForSpeech } from "./number-words.js";
import { spellInitialismsForSpeech } from "./initialisms.js";
import { SDK_LOG_LEVEL } from "../llm/provider-error.js";

/**
 * Everything that changes between the reply the user reads and the text the voice is given.
 * Initialisms first, so the digits they carry ("PM10") are already free-standing when the
 * number speller looks at them. Nothing here touches what Home Assistant displays.
 */
export function prepareTextForSpeech(text: string, language?: string): string {
  return spellNumbersForSpeech(spellInitialismsForSpeech(text, language), language);
}

/** "sl-SI" and "sl" are the same language to a voice, and ElevenLabs refuses the longer form. */
const baseLanguage = (language?: string): string | undefined =>
  language?.toLowerCase().split(/[-_]/)[0] || undefined;

/**
 * What ElevenLabs is told came just before the reply. It is never spoken and not billed. With only a
 * short reply to go by, the voice kept a neighbour's sounds even with the language pinned: the "o" of
 * "Okno v spalnici je odprto." came out short, as in Czech, in every take, and as long as a Slovene
 * speaker's in every take with this in front of it (speech-eval 2026-12-26).
 */
const SLOVENE_LEAD_IN = "Dober dan, tukaj Nives. Z veseljem vam povem, kaj se dogaja v vaši hiši.";

/**
 * SLOVENE_LEAD_IN has one side effect: "Ugasnila" gets the stress on the "a" instead of the "i" at the start
 * of a reply, in every take, and now and then at the start of a later sentence. A stress mark in the
 * spelling changes nothing, so the voice gets this word in phonetic script between slashes, which the v4
 * models read. Inside a sentence it is fine as written, and so are nine other verbs Nives starts its replies
 * with (Prižgala, Izklopila, Nastavila, ...). Judged by ear and by the length of the "a", speech-eval
 * 2026-12-29.
 */
const stressUgasnila = (text: string): string => text.replace(/\bUgasnila\b/g, "/uɡasˈniːla/");

/**
 * What a given voice model needs on the way in. Two things differ between the voices we ship:
 *
 * - The Azure neural voices (microsoft/mai-voice-2.1, Petra/Rok) inflect a bare Slovene numeral for a
 *   case the sentence never asked for and run the letters of "CO2" into a non-word, so the text is
 *   spelled out for them by prepareTextForSpeech. ElevenLabs reads "156 enot", "CO2" and "PM2,5"
 *   correctly as written (verified by ear and by STT round trip, speech-eval 2026-10-11), and the
 *   letter names only make it worse, so it gets the written reply, but for one word (stressUgasnila).
 * - ElevenLabs guesses the language from the text and, on a short Slovene sentence, sometimes guesses a
 *   neighbour, which comes out as wrong word stress. So it is told the language, in
 *   `provider.options.elevenlabs.language_code`, the nesting OpenRouter forwards (a top-level
 *   `language_code` is silently dropped). Only ElevenLabs takes the field. Its v4 models take
 *   SLOVENE_LEAD_IN as well; v3 answers it with a 400.
 */
export function voiceProfile(model: string): { spellForSpeech: boolean; forceLanguage: boolean; leadIn: boolean } {
  const elevenLabs = model.startsWith("elevenlabs/");
  return { spellForSpeech: !elevenLabs, forceLanguage: elevenLabs, leadIn: model.startsWith("elevenlabs/eleven-v4") };
}

export interface ITtsService {
  synthesize(text: string, language?: string): Promise<Buffer>;
}

export class OpenAITtsService implements ITtsService {
  private client: OpenAI;
  private model: string;
  private voice: string;

  private language?: string;

  constructor(apiKey: string, model: string, voice: string, baseUrl?: string, language?: string) {
    this.client = new OpenAI({
      logLevel: SDK_LOG_LEVEL,
      apiKey,
      ...(baseUrl ? { baseURL: baseUrl } : {}),
    });
    this.model = model;
    this.voice = voice;
    this.language = language;
  }

  async synthesize(text: string, language?: string): Promise<Buffer> {
    const lang = language ?? this.language;
    const code = baseLanguage(lang);
    const profile = voiceProfile(this.model);
    const leadIn = profile.leadIn && code === "sl";
    // What the caller displays keeps its digits and its "PM2,5"; only what the voice receives
    // changes, and only for voices that need it (see voiceProfile).
    let spoken = text;
    if (profile.spellForSpeech) spoken = prepareTextForSpeech(text, lang);
    else if (leadIn) spoken = stressUgasnila(text);
    const extra =
      profile.forceLanguage && code
        ? {
            provider: {
              options: {
                elevenlabs: {
                  language_code: code,
                  ...(leadIn ? { previous_text: SLOVENE_LEAD_IN } : {}),
                },
              },
            },
          }
        : {};
    const response = await this.client.audio.speech.create({
      model: this.model,
      voice: this.voice,
      input: spoken,
      // Must be explicit. OpenAI defaults to MP3, but an OpenAI-compatible
      // endpoint need not: at least one defaults to raw PCM, which /api/tts
      // would then serve as audio/mpeg and every caller would play as noise.
      response_format: "mp3",
      // The SDK serialises the params object as the request body, so a field it does not know
      // about reaches the endpoint as-is. The cast is only to get past its parameter type.
      ...(extra as Record<string, never>),
    });
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }
}

export function createTtsService(config: Config): ITtsService | null {
  if (config.ttsProvider === "none") return null;

  const apiKey = config.ttsApiKey ?? config.openaiApiKey;
  if (!apiKey) return null;

  return new OpenAITtsService(
    apiKey,
    config.ttsModel,
    config.ttsVoice,
    config.ttsBaseUrl ?? config.openaiBaseUrl,
    config.ttsLanguage
  );
}
