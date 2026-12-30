# Nives

AI assistant with cognitive memory for Home Assistant. Talk to your smart home naturally — it remembers your preferences, understands your devices, and gets smarter over time.

> _Previously known as **HomeMind PRO**. See the [v2.0.0 changelog](CHANGELOG.md) for migration notes._

Nives is in early access. It's a convenience assistant for everyday things — asking about your home, and changing it when you ask. Treat it as that rather than as something to depend on.

## Quick Start

1. Install this add-on
2. Add your own API key (see [Setup](#setup) below)
3. Start the add-on
4. Restart Home Assistant once when Nives asks (a notification on first install; after updates, a one-click repair under **Settings > Repairs**) — this loads the companion integration
5. Go to **Settings > Voice assistants** and select **Nives** as your conversation agent
6. Talk to your home via Assist!

## How It Works

The add-on runs one service, the Nives server. It understands your smart home, connects to Home Assistant automatically (no URL or token needed), and remembers your preferences, routines and device configurations across conversations.

## What Nives Can Do

- **Answer & control** — ask about any sensor or device you have exposed to Assist, and control them by voice or text ("dim the lounge", "is the bedroom warm?").
- **Remember** — tell it your preferences, baselines, and nicknames once; it uses them across every conversation.
- **Create & manage automations** — ask it to set up, explain, change, list, or delete automations ("turn the porch light on at sunset every day"). It always shows what it will do and waits for your confirmation, and names its automations with a `Nives:` prefix so you can find them under Settings → Automations.
- **Be someone else entirely** — the **Custom Prompt** option replaces her personality outright, so the assistant answering you is whoever you describe. Leave it empty and you get Nives: helpful, plain-spoken, and aware of her own name. Write *"You are HAL 9000, the calm and precise computer from 2001"* and that is who answers — including, inevitably, when you ask her to open the pod bay doors. It applies after the add-on restarts, and everything else — memory, automations, your devices — carries on unchanged underneath.
- **Power your automations (AI Task)** — Nives registers an `ai_task` entity, so any automation can call `ai_task.generate_data` to get an answer or structured data reasoned with your home's context. With a vision-capable model it can also analyze an **image attachment** (e.g. a camera snapshot) — useful for smarter, low-false-alarm camera/doorbell notifications.

---

## Voice and transcription (optional)

Nives can speak and listen for your Assist pipeline. Both run on your own OpenRouter key. With **Provider** `openrouter` that is your **API Key**, and there is nothing more to set. With any other provider, paste an OpenRouter key into **Voice Key**: Nives then speaks and listens with it, while your conversations keep using the provider you chose. You'll find the settings in the add-on's Configuration tab, under **Voice and transcription**.

| Option | Description |
|--------|-------------|
| Voice Key | An OpenRouter key for voice and transcription (it starts with `sk-or-`). Only needed when **Provider** is not `openrouter`. When set, it is used instead of your API Key |
| Transcription | Off by default. Turn it on to let Nives do the listening too (see below) |
| Voice | Leave it on `off` to keep the voice your Assist pipeline already uses, which is right for English and most languages. Pick a voice only when Nives offers a better one for your language (today: Slovene; see below) |

### Let Nives do the speaking (optional)

Home Assistant can already read replies aloud, but the free local voices are
thin outside English, and in some languages the only one available sounds like a
news bulletin read by a machine.

For English and most other languages, leave **Voice** on `off`: Nives then
answers in the voice your Assist pipeline already uses, such as Piper or Home
Assistant Cloud. The setting is for languages where Nives has a better voice.

Pick a **Voice** and restart the add-on. Within a couple of minutes Nives
appears as a **Text-to-speech** choice in your Assist pipeline (Settings → Voice
assistants), speaking in a voice native to that language rather than a foreign
one sounding out the words. (In a hurry? Reloading the Nives integration under
Settings → Devices & services makes it appear at once.) Speaking is paid from
your OpenRouter key.

Three voices are available today, all Slovene:

| Setting | Voice |
|---|---|
| `off` | Your Assist pipeline's own voice (the default) |
| `slovene_female` | A woman's voice |
| `slovene_male` | A man's voice |
| `slovene_female_premium` | A woman's voice that sounds more natural, at three to four times the price |

The premium voice is the one we would pick for a home that talks to Nives a lot:
it reads like a person rather than a careful announcer. It costs about one US
cent for two sentences. For 50 replies of 100 characters a day, that is about
$12 a month, against about $3 with a standard voice (prices as of December
2026). A premium man's voice will follow when one passes the same listening
test.

More languages will follow as each is tested. A voice is added only when it is
genuinely good in that language — a bad voice is worse than none, and the local
ones are free.

> **The voice also settles the grammar.** Slovene changes the words a speaker
> uses about themselves depending on whether the speaker is a woman or a man,
> and so do Croatian, Czech, Polish, Russian, Hebrew and Arabic. Whichever voice
> you pick decides that, in the written reply as well as the spoken one — even
> if you have given Nives a personality of your own.

> **A voice speaks one language.** Nives offers herself as a speaking choice
> only for the language of the voice you picked, so a Slovene voice will not be
> offered to an English pipeline. What counts is the assistant's own
> **Language**, at the top of its settings, not its speech-to-text language: an
> assistant first created in English keeps English there until you change it. If you run Assist in more than one language,
> keep Home Assistant's own text-to-speech for the others.

### Let Nives do the listening (optional)

Home Assistant needs a speech-to-text engine to turn what you say into words
before Nives can answer. The engines that run on your own box are excellent for
English, but on smaller hardware they tend to struggle with names — "Nives"
especially — and with languages other than English.

Turn **Transcription** on and restart the add-on. Within a couple of minutes
Nives appears as a **Speech-to-text** choice in your Assist pipeline (Settings →
Voice assistants), using high-quality transcription paid from your
OpenRouter key. (In a hurry? Reloading the Nives integration under
Settings → Devices & services makes it appear at once.) Listening is
inexpensive next to thinking: a typical spoken command costs a small fraction of
the reply it produces. Nives is told which language your pipeline speaks, so
short commands in your own language are understood rather than guessed at.

> **What this changes about your privacy.** With Transcription off, only your
> written request and your home's device list go to the cloud. With it on, the
> audio of what you say is sent to be transcribed as well. That is why it is
> off until you choose it. Everything else is unchanged, and you can turn it
> back off at any time — a couple of minutes after the add-on restarts, Nives
> removes itself from the Speech-to-text list and your pipeline falls back to
> the engine it used before.

Prefer to keep audio on your own hardware? Leave this off and use a local engine
in the pipeline; Nives works exactly the same, it just receives the words rather
than the sound.

---

## Bring Your Own Key (BYOK)

Nives runs on your own API key from any supported provider. Your data goes directly to the provider, with no middleman.

Two things to get right, and chat will fail if either is wrong:

1. Your model **must** support function / tool calling. That is how Nives controls your home, and a model without it returns HTTP 404 ("No endpoints found that support tool use").
2. Memory extraction quality varies by model. Some small open-weight models don't store facts reliably.

Going deep on local or Ollama setups? The open-source [home-mind](https://github.com/hoornet/home-mind) project is built around exactly that, and it's the same engine.

### Setup

1. Get an API key from your chosen provider (Anthropic, OpenAI, OpenRouter, Mistral, or Ollama)
2. In the add-on Configuration tab:
   - Set **Provider** to your chosen provider
   - Paste your **API Key**
   - Set a **Model** — optional for Anthropic, OpenAI, OpenRouter and Mistral (each has a sensible default: Claude Haiku 5.5 on Anthropic and OpenRouter, GPT-6 Luna on OpenAI, Mistral Small on Mistral); **required for Ollama**, where you must enter the model you pulled (e.g. `qwen3:8b`)
3. Save and start the add-on

If no API key is set for the selected provider (Ollama needs none), the add-on does not start the assistant. Instead Home Assistant shows a notification, **Nives needs an API key**, saying where to get one and where to enter it. Save a key and restart the add-on, and the notification goes away.

### BYOK Configuration

| Option | Description |
|--------|-------------|
| Provider | `anthropic`, `openai`, `openrouter`, `mistral`, or `ollama` |
| API Key | Your provider API key |
| Model | Model ID. Optional for Anthropic / OpenAI / OpenRouter / Mistral; **required for Ollama** |
| API Base URL | Custom endpoint. Leave empty for cloud providers; for Ollama, defaults to `http://homeassistant:11434/v1` if you leave it blank. Mistral defaults to `https://api.mistral.ai/v1`; set it only for a different Mistral endpoint |

### Supported Providers

- **Anthropic** — Claude models (direct API)
- **OpenAI** — GPT models (direct API)
- **OpenRouter** — Access to many models via a single key (recommended for BYOK)
- **Mistral AI** — Mistral models (direct API, key from console.mistral.ai)
- **Ollama** — Local models running on your network

### OpenAI notes

- `gpt-6-luna` is the default when Model is left empty.
- Some of OpenAI's newer models, such as `gpt-5.6-luna` and `gpt-6-luna`, accept Nives's tools only without thinking. Nives notices and turns thinking off for them, whatever **Thinking Effort** says.
- `gpt-6.1-terra` may not work: OpenAI's documentation says that its tools need an interface Nives does not use.
- OpenAI ends its older models one by one, and a model that has ended gives no replies. If yours stops answering, look it up on OpenAI's [deprecations page](https://developers.openai.com/api/docs/deprecations). `gpt-5`, `gpt-5-mini`, `gpt-5-nano` and `o3` ended on 11 December 2026; `gpt-4o`, `gpt-4o-mini`, `gpt-4.1` and `gpt-4.1-mini` end on 14 January 2027.

### Mistral notes

Models that support tool calling, which Nives needs:

- `mistral-small-latest` — the default when Model is left empty
- `mistral-medium-latest`
- `ministral-8b-latest`, `ministral-14b-latest`

Mistral's [function calling page](https://docs.mistral.ai/studio/conversations/function-calling) is the authoritative list.
Checked against the live service on 2026-10-13 with `ministral-8b-latest`: streamed replies, device control through
tool calls and memory extraction all work. The larger models were not part of the test workspace's plan, so they are
listed on Mistral's word, not ours.

Known limitations:

- **Thinking Effort** works as `none` only on Mistral. Any other value is left out, and the add-on log says so once. With its reasoning turned up, Mistral returns the answer in a format Nives does not read yet. The Ministral models refuse the setting altogether; Nives notices and stops sending it.
- For the same reason, models that always include their reasoning in the answer are not supported yet.
- Nives adjusts its requests for `api.mistral.ai` only. A Mistral-compatible endpoint on another host gets the standard requests, which the live service accepted in our test, but it is not something we check.
- Coming from Ollama? Clear the **API Base URL**, otherwise your requests keep going to the old address. When one is set, the add-on log names it at startup.
- Memory extraction quality on the smallest Ministral models is unverified.
- The camera-snapshot AI Task needs a model that accepts images, for example `mistral-medium-latest`.

---

## Companion Integration

The **Nives** conversation agent integration is automatically installed when the add-on starts. No manual installation needed.

After installing or updating, Home Assistant needs one restart to load the integration. After an update, Nives files a **Restart required** repair under **Settings > Repairs** — click Submit there to restart at a moment that suits you. On a fresh install it leaves a notification instead, and you restart via Settings > System > Restart. Either way, the add-on never restarts Home Assistant by itself.

Once restarted, go to **Settings > Voice assistants** and select **Nives** as your conversation agent.

### API access (advanced)

The add-on's HTTP API uses an access token. It is generated on first start and
handed to the companion integration automatically — **there is nothing to
configure.** The add-on only begins requiring the token once the integration has
confirmed it has it, so the two can never get out of step; the add-on log says
which state it is in on every start.

It only matters if you call the API yourself (a script, or the add-on's port
mapped to your network). In that case, read it from your Home Assistant
configuration folder — `nives/.api_token`, e.g. with the File Editor, SSH or
Terminal add-on — and send it as a bearer token:

```
curl -H "Authorization: Bearer <token>" http://<addon-host>:3100/api/chat ...
```

`/api/health` stays public so monitoring doesn't need the token.

### One memory for the whole household

Nives keeps one memory for everyone in your home. Whatever you tell a voice
satellite is also known when you type in the app or on the dashboard, and the
other way round.

If you would rather each person had a memory of their own, go to **Settings >
Devices & services > Nives > Configure** and turn **Shared memory** off. Each
Home Assistant user then gets a separate memory when they talk to Nives in the
app or on the dashboard. Voice satellites and automations are not signed in as
anyone, so they use the memory in **Memory name** (`default` unless you change
it), which you can also change there.

**Upgrading from 2.6 or earlier.** Older versions gave each Home Assistant user
a memory of their own, apart from the one voice satellites used, so one home
could end up with two memories that could not see each other. The first time
the new version loads, Nives copies the facts from those older memories into the
shared one, skipping anything it already knew. This happens once. The originals
stay where they were, so if you turn shared memory off later, everyone's own
memory is still there as it was when you upgraded.

---

## Common Options

| Option | Description |
|--------|-------------|
| Custom Prompt | The assistant's personality — what you write replaces the default persona outright (e.g. "You are HAL 9000, the calm and precise computer from 2001"). This is the one place to set it; it applies once the add-on restarts. Leave empty for the default. |
| Maximum Answer Length | How much room one answer gets, in tokens. Leave it empty and Nives chooses. Raise it if long answers stop before they finish, which is most likely when you ask about several sensors at once or over a long period. Longer answers cost a little more. Spoken answers stay short whatever you set here. |
| Thinking Effort | How much the model thinks before it answers: `none`, `minimal`, `low`, `medium` or `high`. Lower is faster and cheaper, which you notice most with voice; higher can help with harder questions. Leave it empty to use the model's own default. A model that does not support this setting simply ignores it. |
| Room map from exposed entities | On by default. Nives keeps a room map of your home, and it lists the entities you have exposed to Assist (Settings, Voice assistants, Expose), the same set Home Assistant's own assistant sees. If you have exposed nothing, the map is empty and Nives tells you so. Turn it off to list entities by type instead. This only decides which entities are in the map; what Nives can reach is the next option. |
| Limit Nives to exposed entities | On by default. Nives reads and controls only the entities you have exposed to Assist, just like Home Assistant's own assistant; anything you have not exposed is out of its reach, even by name. A few things to know: an exposed group still controls all of its members, exposed or not; voices (text-to-speech engines) never need exposing, but the speaker an announcement plays on does; something you expose while the add-on is running can be used straight away, so when Nives says something is not exposed, you can expose it and ask again, and it shows up in the room map within 30 minutes; and the automations Nives writes for you follow the same limit, so if one you ask for needs something you have not exposed, Nives tells you before asking you to confirm it. When Nives reads an automation, it leaves out any part that names something you have not exposed, selects a device or area, or does something Nives may not do, and it leaves such an automation as it is: no changes, no new name, no deleting. If you have exposed nothing, Nives can reach nothing, and a notification tells you how to expose devices; while Home Assistant can't yet say what is exposed, Nives waits rather than guessing, and tells you if that lasts. Turn this off to let Nives reach every entity in the house. |
| Room map entity types | Advanced. Which entity types go in the room map when it is not built from exposed entities: a comma-separated list such as `light,switch,climate,sensor`, or `all` for every entity in the house. Leave empty for a sensible default. |
| Log Level | `debug`, `info`, `warn`, or `error`. Use `debug` for troubleshooting. |

**What Nives may do, whatever the settings.** Nives sticks to everyday device control: switching and dimming, locks, covers, climate, media players, vacuums, your exposed scripts and scenes, helpers and timers, to-do lists, calendars, weather, announcements and notifications. Anything else is off-limits, whoever asks: restarting or stopping Home Assistant, the host, add-ons and backups, shell and REST commands, MQTT, and the services other integrations add for themselves. A request that names no device is only carried out for notifications and the shopping list. Notifications from Nives carry a title and a message with simple display options, and no links to tap, buttons, pictures or files. A web address in the text is always written out in full. When Nives looks at your devices, it doesn't see access tokens or GPS coordinates. To let Nives run something beyond this, put it in a script and expose the script to Assist. Nives plays media from your music and video libraries (such as Jellyfin, Plex, DLNA servers or Music Assistant), radio stations, audio from your local media folder and streaming services; not camera recordings, photo libraries or web addresses. It sends an alarm or lock code only a few times in ten minutes. The automations Nives writes follow the same rules, and in addition they start only from your devices, the time, the sun, zones, calendars, tags or a spoken sentence, don't fire events, use device triggers or actions, or carry security codes, and their templates stick to simple shapes: reading a device by its name, such as `states('sensor.kitchen_temperature')`, what triggered the automation, the time, numbers and text, with simple formatting such as rounding and comparisons. Nives changes automations only in a conversation, after showing you a preview and hearing your yes.

---

### What Nives remembers

Nives picks up lasting facts from your conversations: preferences, routines,
names, what is normal for your home. You can ask what it remembers, correct it,
or ask it to forget something.

- **With many memories, Nives picks the ones that fit your question.** Up to
  about 300 short memories go along with every request. Past that, the ones that
  share words with what you said go first, then the most recent.
- **A corrected memory is replaced.** The earlier version is no longer used and
  is deleted after 30 days.
- **A forgotten memory is deleted at once**, with its earlier versions, when you
  ask in the app or on the dashboard. Backups made before that still hold it, and
  the conversation in which you said it is kept for about a day, like any other.
- **What someone has Nives forget by voice can be put back.** Nives can't tell
  who is speaking at a voice satellite. It takes the memory out of use and keeps
  it for 30 days on the Nives page, where you can put it back or delete it right
  away, with its earlier versions. You can also ask Nives in the app or on the
  dashboard to delete it for good. The same goes for anyone else who isn't
  signed in to Home Assistant. A tablet on the wall counts as whoever is signed
  in on it. A door, alarm or Wi-Fi code, PIN or password that an earlier
  version saved is deleted at once; forget it on the Nives page.
- **Anyone who can talk to Nives can hear what it remembers**, at a voice
  satellite as much as in the app, and can teach it something new or ask it to
  forget something. With **Shared memory** off, people signed in to Home
  Assistant each get a memory of their own, but satellites still use the
  household's.
- **Nives doesn't save door, alarm or Wi-Fi codes, PINs or passwords to its
  memory**, also when you ask it to; error codes are remembered as usual. One
  that an earlier version saved is no longer used or read out. It stays on the
  Nives page, without its text, until you forget it there. Nives recognises
  codes by how they are said, so if one ever slips through, forget it on the
  page too. The other way round, a few memories with a number in them may be
  taken for a code; please tell Nives those again in other words.

**The Nives page.** Nives has a page in Home Assistant's sidebar that everyone
in the house can open. It lists what Nives remembers for the household, and
anyone can correct a memory there or forget it. A corrected memory shows what it
said before, with a button to put that back. Memories replaced in the last 30
days are listed underneath, where you can also put one back or delete it right
away, and so are memories someone who wasn't signed in had Nives forget. A code,
PIN or password an earlier version saved is shown as hidden, so you can forget
it; like Nives itself, the page recognises these by how they are said. With
**Shared memory** off, each person also sees the memories Nives keeps only for
them, and nobody else's. People with read-only access to Home Assistant can look
but not change anything. Both need Home Assistant's Supervisor 2026.10.4 or
newer, which tells the page who is looking; with an older one, the page shows
the household's memories only, and everyone who opens it can change them. The
add-on puts the page in the sidebar once; if you don't see it, open the add-on
and turn on **Show in sidebar**.

**Upgrading from 2.12 or earlier.** Nives moves your memories to its new
database the first time the new version starts, usually within seconds. The old
data stays in the add-on's folder for 30 days and is then deleted, so until then
it can still hold a memory you have since asked Nives to forget. Clearing the
whole memory deletes the old data at once too.
If you restore an older version of the add-on, it has the memories from before
the upgrade, not what Nives learned since.

## Data & Privacy

**Stored on your device, always:**
- Conversations in `/data/conversations.db`
- Memories in `/data/memory.db`
- No telemetry

Nothing is stored anywhere else — there is no copy of your memories or your home on our side.

**What is sent to the AI model, on every message:**

To answer usefully, Nives has to tell the model about your home. Each request includes:
- your message and recent conversation
- what Nives remembers about you and your home, up to a size limit
- your home layout — floors, rooms, and the device IDs in them
- the capabilities of your lights
- the results of anything it looks up to answer you (device states, history)

It goes to whichever provider's key you entered, and we're not in the path at all. With a Voice Key, the audio of what you say and the text Nives reads out go to OpenRouter, for the parts you switched on. If you'd rather none of it left your network, run a local model via Ollama in BYOK mode (see the note above about local setups).

## Troubleshooting

- **Nives doesn't answer, or a notification says Nives needs an API key**: Add your key in the add-on's Configuration (see [Setup](#setup)) and restart the add-on. If a key is set and it still doesn't answer, check the Log tab: an invalid key is the most common cause.
- **Nives doesn't appear in Voice assistants**: Restart Home Assistant Core once after the add-on starts — there should be a notification (or, after updates, a repair under Settings > Repairs) reminding you.
- **Nives forgot something you told it**: look in the add-on log for a line starting with `[memory] Memory bucket`. It appears when a request used an empty memory while another one holds facts, which means **Shared memory** is off (see [One memory for the whole household](#one-memory-for-the-whole-household)) or a script is choosing its own memory name. If a single memory is missing, look on the Nives page under **Forgotten in the last 30 days**, since someone may have had Nives forget it by voice, and under **Replaced in the last 30 days**, where it is when a newer one took its place.
- **Slow responses**: LLM responses can take 10–60 seconds depending on the model and tool usage. This is normal.
- **A notification says Nives hasn't moved its memories yet**: after an upgrade from 2.12 or earlier, moving them didn't work at the first try. Nothing is lost, and Nives tries again every 10 minutes. Restart the add-on if the notification stays, and [tell us](https://github.com/hoornet/nives/issues) if that doesn't help; the line starting with `[memory] Could not move` in the add-on's log says why.

## Support

- [GitHub Issues](https://github.com/hoornet/nives/issues)
