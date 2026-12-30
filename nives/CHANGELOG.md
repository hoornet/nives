# Changelog

## 2.15.3

- **Nives no longer uses door, alarm or Wi-Fi codes, PINs or passwords that an earlier version saved.** Since 2.13.4 it doesn't save them any more; now it also leaves out the ones it still has. If you had Nives tell guests the Wi-Fi password, it won't do that any longer. The Nives page in Home Assistant's sidebar lists them without their text: please open it and forget them there.
- **Nives recognises more ways of giving a code**, also without the word code or password. It goes by how something is said, so if you ever told it a code in other words or in another language, look for it on the page and forget it.
- A few other memories with a number in them may be taken for a code and left out too. If Nives no longer knows something like that, please tell it again in other words.
- Home Assistant will ask for one restart, as with every update. Server 0.24.3.

## 2.15.2

- **OpenAI: a new model when you haven't picked one.** With **Provider** set to `openai` and **Model** left empty, Nives now uses `gpt-6-luna`. It takes over from `gpt-5-mini`, which OpenAI ended on 11 December 2026, and costs less. If you entered a model yourself, that one stays. `gpt-5`, `gpt-5-mini`, `gpt-5-nano` and `o3` have all ended, so if yours is one of them, please pick another or leave **Model** empty.
- **OpenAI's newer models.** Some of them, such as `gpt-5.6-luna` and `gpt-6-luna`, accept Nives's tools only without thinking. Nives now notices that and turns thinking off for them, whatever **Thinking Effort** says.
- On 14 January 2027 OpenAI also ends `gpt-4o`, `gpt-4.1`, `gpt-4.1-mini` and `gpt-4o-mini`, which was the example in the settings. If you use one of them, please pick another model before then, or leave **Model** empty.
- Home Assistant will ask for one restart, as with every update. Server 0.24.2.

## 2.15.1

- **A new speaker for the premium Slovene voice.** ElevenLabs, the company behind it, retires the voice Nives has used so far after 31 December 2026. `slovene_female_premium` now speaks with another woman's voice from the same company, which we picked by ear from the ones ElevenLabs offers in its place. Your setting stays as it is. If you use this voice, please update before the end of the year, because after that an earlier version of Nives may stay silent.
- Home Assistant keeps recordings of replies it has spoken, so a reply you have heard before can still come in the earlier voice. To start fresh, run Home Assistant's action `tts.clear_cache` once after the update.
- The two standard Slovene voices stay as they are. They need Nives 2.10.0 or newer, because the older version of the Microsoft voices is retired on 31 December as well. If you update from a version before that, the voices also need your own OpenRouter key: enter it as **API Key** with **Provider** set to `openrouter`, or as **Voice Key**.
- The settings and the documentation give the current price of the premium voice: three to four times that of the standard voices, or about one US cent for two sentences.
- If a provider repeats your API key in an error message, the log shows (key) in its place, also for a key that doesn't start with something typical such as `sk-`.
- The libraries Nives uses to reach the model providers are updated.
- Home Assistant will ask for one restart, as with every update. Server 0.24.1.

## 2.15.0

- **A memory forgotten by voice can be put back.** When someone who isn't signed in to Home Assistant asks Nives to forget something, for example at a voice satellite, Nives takes it out of use, and the Nives page in the sidebar lists it for 30 days. You can put it back there or delete it right away. Nives tells you so when it confirms.
- When you ask in the app or on the dashboard, a memory is still deleted at once, with its earlier versions, also one that someone had Nives forget by voice before. So is a door, alarm or Wi-Fi code, PIN or password Nives recognises, whoever asks.
- **You can ask something back before you say yes.** When Nives asks whether to forget a memory, you can first ask why it has it or what else it knows. Nives answers, and forgets the memory only once you agree.
- Home Assistant will ask for one restart, as with every update. Until then, a memory you have Nives forget in the app or on the dashboard is kept on the page as well. Server 0.24.0.

## 2.14.0

- **A page that shows what Nives remembers.** Nives now has a page in Home Assistant's sidebar, for everyone in the house. Read through what it remembers, correct a memory that isn't right, or forget one. As in conversation, Nives doesn't save a door, alarm or Wi-Fi code, PIN or password written in a correction.
- If an earlier version saved a door, alarm or Wi-Fi code, PIN or password, the page shows it as hidden, so you can forget it. Like Nives itself, the page recognises these by how they are said.
- **Changed your mind about a correction?** A corrected memory shows what it said before, with a button to put that back. Memories replaced in the last 30 days are listed on the page too, where you can also put one back or delete it right away.
- With Shared memory off, each person also sees the memories Nives keeps only for them, and nobody sees anyone else's. This needs Supervisor 2026.10.4 or newer; with an older one, the page shows the household's memories.
- If your memories from an earlier version can't be moved, an administrator can start with an empty memory from the page.
- **A link in a notification always shows where it goes.** Nives can still send you a web address, but only written out in full, not behind other words. Bold text and line breaks still work. Automations whose notifications have other links or pictures in the text keep working, but you change them in Home Assistant, not by asking Nives.
- **A value in a notification is always filled in.** Home Assistant no longer fills in templates in a notification that is sent directly, so Nives looks the value up and writes it out. Automations can still use templates.
- GPS coordinates stay hidden from Nives in more places, such as the address sensor of the Home Assistant phone app.
- Home Assistant will ask for one restart, as with every update. Server 0.23.0.

## 2.13.4

- **Nives no longer saves door, alarm or Wi-Fi codes, PINs or passwords to its memory**, even when asked to, because anyone who can talk to Nives can hear what it remembers. Error codes and other codes that open nothing are remembered as before. Nives recognises these by how they are said, so if one ever slips through, or you told an earlier version one, ask Nives what it remembers and have it forget it.
- **Notifications from Nives are plain**: a title and a message, with display options such as priority, a tag or a sound, but no links to tap, buttons, pictures or files. Automations that send notifications with buttons keep working, and you can still change them in Home Assistant, though no longer by asking Nives.
- **When Nives looks at your devices, it no longer sees access tokens or GPS coordinates**.
- When Nives turns something on, it only hears back about devices you have exposed, as long as **Limit Nives to exposed entities** is on (the default).
- Home Assistant will ask for one restart, as with every update. Server 0.22.4.

## 2.13.3

- **The log also leaves out codes with Slovenian names**, such as koda, geslo, šifra and PIN, also in the name of a helper, such as `input_number.koda_vrata`. If you have posted a log from an earlier version somewhere public, check it for codes, and look through a new one before you post it.
- **A message that mentions a code or a password is left out of the log as a whole**, for example a notification that says "Geslo je hruska".
- If a memory can't be deleted right away, Nives asks you to try again in a moment and says that you may have to confirm once more.
- If a newer memory replaces one while Nives is still asking whether to forget it, Nives quotes the old one the way it was saved.
- Home Assistant will ask for one restart, as with every update. Server 0.22.3.

## 2.13.2

- **Assist tells you what went wrong with your AI provider.** If the key is refused, for example, Nives now says so and suggests checking the API key, in the chat, by voice and in AI tasks.
- **It's harder to delete a memory or change an automation by accident.** If you repeat the request that started a conversation, Nives normally asks again instead of going ahead. An empty message, or one that came in before its question, doesn't count as a yes either.
- **The log leaves out what is written into text helpers**, such as `input_text.door_code`, whatever they are called. It also recognises more number helpers that hold a code, such as `input_number.alarm_pin`, and more ways of writing codes and passwords. If you have posted a log from an earlier version somewhere public, check it for codes.
- Home Assistant will ask for one restart, as with every update. Server 0.22.2.

## 2.13.1

- **When your AI provider returns an error, the add-on's log says why in a short line** with the reason and, where there is one, the status, also for speech and transcription, instead of the provider's whole answer.
- When Nives operates a lock or an alarm, the log of that action leaves out the code, also when Home Assistant refuses it. If you have posted a log from 2.13.0 or an earlier version somewhere public, check it for codes.
- Programs that use the Nives API get the kind of error and, where it helps, a hint such as "Check the API key".
- Home Assistant will ask for one restart, as with every update. Server 0.22.1.

## 2.13.0

- **Nives keeps its memories in a database of its own.** Your memories move over by themselves the first time this version starts, usually within seconds, and Nives goes on remembering everything it knew. Conversations, settings and automations stay as they are.
- **Nives finds the right memory, also when it has a lot of them.** Up to about 300 short memories now go along with every question, where it used to be 100 at most. Past that, Nives picks the ones that share words with what you asked, also when the endings differ, as they do in Slovenian.
- **The add-on is lighter.** In our test it needed about a third of the RAM, and the separate memory engine no longer runs in the background.
- **Small corrections stick.** Changing one short word in a longer memory, such as a pet's name, now replaces that memory.
- **Forgetting is thorough.** When you ask Nives to forget something, it is deleted at once, with its earlier versions. When you correct something, the earlier version is no longer used and is deleted after 30 days.
- The data of the earlier memory engine stays in the add-on's folder for 30 days after the move and is then deleted. Until then it can still hold a memory you have since asked Nives to forget. Clearing the whole memory deletes it at once.
- If moving the memories doesn't work at the first try, Home Assistant shows a notification and Nives tries again every 10 minutes. Until then it controls your home as usual, without its memories.
- Home Assistant will ask for one restart, as with every update. Server 0.22.0.

## 2.12.4

- **Ask about your home's history by voice and get an answer.** Questions across several sensors, such as "which room was the most humid this week?", often ended with Nives saying it had run out of room. It now has enough room to think first, and spoken answers stay short.
- **Tell Nives many things at once and it remembers them all.** When one message held a long list of facts, Nives could fail to save any of them.
- If you use a local model with a small context window and it now refuses requests as too long, set a lower Maximum Answer Length.
- Home Assistant will ask for one restart, as with every update. Server 0.21.4.

## 2.12.3

- **Nives's long-term memory now holds only the facts it remembers about you and your home.** Until now, Nives passed each message to its memory engine to look for related memories, and the engine sometimes kept a message itself. Such messages didn't show up among your memories, and asking Nives to forget something didn't remove them. Nives no longer passes your messages on, and removes the ones that were kept when the add-on starts. The memories Nives lists for you stay. Older Home Assistant backups and the memory engine's own files can still hold traces of removed messages.
- Your messages no longer appear in the add-on's log through the memory engine.
- Clearing the whole memory through the API now clears all of it, also when there are more than 100 memories, and returns an error if something could not be deleted.
- The documentation now says it more precisely: with each request, Nives sends the AI model what it remembers about you, up to a size limit, not only the memories related to your question.
- Home Assistant will ask for one restart, as with every update. Server 0.21.3.

## 2.12.2

- Nives now runs on Node.js 24.24.0, the December security release, and the libraries it uses to reach Home Assistant and the model providers are updated.
- If a program of your own sends the Nives API a request that isn't valid JSON, it gets a short error, and the add-on's log gets one line with the reason, without the request's content.
- The add-on's log no longer prints a complete stored memory after each start. The short line for each new fact Nives remembers stays.
- Home Assistant will ask for one restart, as with every update. Server 0.21.2.

## 2.12.1

- If you run the Nives server on its own with Docker and reach Home Assistant over HTTPS with a self-signed certificate (`HA_SKIP_TLS_VERIFY=true`), Nives can read and control your devices again. The add-on talks to Home Assistant directly and was not affected.
- The libraries Nives uses to reach Home Assistant and the model providers are updated.
- Home Assistant will ask for one restart, as with every update. Server 0.21.1.

## 2.12.0

- **Nives can speak and listen whichever provider you chat with.** Voice and transcription run on an OpenRouter key, and until now they worked only with **Provider** set to `openrouter`. Now you can paste an OpenRouter key into the new **Voice Key** setting and keep Anthropic, OpenAI, Mistral or a local Ollama model for the conversation. If you already use OpenRouter, leave it empty and nothing changes. The add-on's log says which key voice is paid from. A key from another provider pasted there by mistake is not used and not sent anywhere; the log says so.
- **Nives Cloud closed on 1 December 2026, so its settings are gone.** **LLM Mode** and the Cloud key are removed from the configuration; Nives always runs on your own key. Your voice and transcription choices, memories, automations and other settings stay as they are. If no key is set, Home Assistant shows the "Nives needs an API key" notification, as before.
- The libraries Nives uses to reach Home Assistant and the model providers are updated.
- Home Assistant will ask for one restart, as with every update. Server 0.21.0.

## 2.11.0

- **Your own Anthropic key now gets Claude Haiku 5.5 by default.** If you use an Anthropic key and left **Model** empty, Nives now uses Claude Haiku 5.5 (`claude-haiku-5-5`) instead of Claude Haiku 4.5. It is the model Nives already picks on OpenRouter, and it did best in our home-control tests. To stay on Claude Haiku 4.5, set **Model** to `claude-haiku-4-5-20251001`. If you chose a model yourself, nothing changes.
- **With an Anthropic key, a model written the way OpenRouter names it now works too.** If **Model** says, for example, `anthropic/claude-haiku-5.5`, Nives uses Anthropic's name for the same model, `claude-haiku-5-5`, and says so in the log. Spaces before or after a key, model or address in the configuration are ignored too.
- **A Nives Cloud key keeps working until 1 December 2026, and then Nives switches by itself.** From 1 December the add-on uses your Bring Your Own Key settings, even if **LLM Mode** still says `cloud`, so there is nothing to do on the day. If it is running at the time, it restarts itself just after midnight (UTC) to make the switch. Add your own key under Bring Your Own Key before then, and your memories, automations and settings stay as they are.
- **If no API key is set, Home Assistant tells you.** When the selected provider needs a key and none is set, Home Assistant shows a notification, "Nives needs an API key", saying where to get one and where to enter it. Save the key and restart the add-on, and the notification goes away; until then it comes back every 6 hours, since Home Assistant forgets notifications when it restarts. Ollama needs no key, so nothing changes there.
- With your own Anthropic key, a request that needs many lookups now ends the same way as with the other providers: if the model still asks for more lookups instead of answering, Nives tells you it could not answer rather than staying silent.
- When a key runs out of credit, the message now points to your provider or to using another key in the add-on's configuration. If you set up the integration by hand, the API token field and its error message now describe the token the add-on creates for you.
- The libraries Nives uses to reach the model providers and to keep your conversation history are updated.
- Home Assistant will ask for one restart, as with every update. Server 0.20.0.

## 2.10.1

- **Nives keeps strictly to what you have exposed to Assist.** This is a security update, and we recommend installing it.
- **Nives sticks to everyday device control, whoever asks.** It switches and dims, works locks, covers, climate, media players and vacuums, runs your exposed scripts and scenes, sets helpers and timers, and uses your to-do lists, calendars, weather, announcements and notifications. Everything else is off-limits: restarting or stopping Home Assistant, the host, add-ons and backups, shell and REST commands, MQTT, and the services other integrations add for themselves, some of which could reach devices you never exposed. If you want Nives to run something beyond this, put it in a script and expose the script to Assist.
- **Every request has to name what it acts on.** A request that names no device is only carried out for notifications and the shopping list; anything else needs a device you have exposed. Device and service names are also checked before they reach Home Assistant, a notification goes to the recipients you set up, not to one Nives picks, media plays from your music and video libraries (such as Jellyfin, Plex, DLNA servers or Music Assistant), radio stations, audio from your local media folder and streaming services, but not from camera recordings, photo libraries or web addresses, and Nives sends an alarm or lock code only a few times in ten minutes.
- **Automations Nives writes follow the same rules, and a few more.** They start only from your devices, the time, the sun, zones, calendars, tags or a spoken sentence; they don't fire events, use device triggers or actions, or carry security codes; and their templates stick to simple shapes: a device read by its name, what triggered the automation, the time, numbers and text, with simple formatting and comparisons. An automation of yours that names something you haven't exposed, or selects a device or area, Nives now leaves as it is: no changes, no new name, no deleting. Home Assistant's automation editor often selects devices, so expect this on many automations you built by hand. Nives creates, changes and deletes automations only in a conversation, after you have seen the preview and said yes.
- **If nothing is exposed, Nives reaches nothing.** Until now, exposing nothing meant Nives had no limit at all. Now it can't see or control any device until you expose some, and a notification in Home Assistant explains how (Settings, Voice assistants, Expose). Home Assistant exposes common devices such as lights and switches by default, so most homes notice no change. While Home Assistant can't yet say what is exposed, Nives waits instead of guessing, tells you in a notification if that lasts, and the room map follows the same rule.
- Before release, an independent review tried to get past these rules, and every way it found is now closed and tested. The checks were also run against a real Home Assistant with every change blocked: names that could reach other parts of Home Assistant and the actions above were refused before any request left, and exposed devices still worked. No settings to change. Home Assistant will ask for one restart, as with every update. Server 0.19.1.

## 2.10.0

- **Nives Cloud is closing.** Nives Cloud closes on 1 December 2026, and its keys stop working that day. If you use a Nives Cloud key, set **LLM Mode** to `byok` and add your own key before then. Your memories, automations and settings stay as they are, and Nives posts a notification in Home Assistant with the steps. Until 1 December, Cloud keys keep working as before.
- **Your own key is now the default.** New installs start on your own key with OpenRouter selected. With OpenRouter and no model chosen, Nives now uses Claude Haiku 5.5: it scored best in our home-control tests and costs a tenth of Claude Haiku 4.5, the previous default there. If you picked a model yourself, nothing changes.
- **Voice and transcription work with your own OpenRouter key.** Set **Provider** to `openrouter` and transcription and the Slovene voices run on your own key; the settings stay where they were. The two standard Slovene voices move to the newer version of the same Microsoft voices, because the current version is retired at the end of December. They sound the same. Before release, Nives spoke a Slovene sentence in the new voice on an OpenRouter key and transcribed it back word for word.
- **A long request ends in an answer.** When a request needs many lookups, Nives stops after a set number and answers with what it found. Some newer models refused that last step, so the request ended in an error. Nives now asks those models in a way they accept, and if a model still asks for more lookups instead of answering, Nives tells you it could not answer rather than staying silent.
- The add-on no longer contacts the Nives Cloud site when it starts, and the balance notifications are gone along with the top-ups they pointed to. Any of them still showing, and the old out-of-credit notice, are cleared when the add-on starts. When a key runs out of credit, the message now points to your provider.
- If the add-on's port is already taken, the server now stops with a clear message in the log instead of reporting itself ready.
- The libraries Nives uses to reach the model providers are updated, including a security fix in the one it uses for web requests. The add-on's build no longer keeps GitHub credentials after it has fetched the code.
- Before release, the main paths were checked with real requests, not only with the automated tests: a question that needed a device lookup was answered in Cloud mode and on your own Anthropic key with Claude Haiku 5.5, and the closing notice reached Home Assistant. That was on a test setup rather than a real Home Assistant, so if something behaves differently for you, tell us and we'll be happy to help. Home Assistant will ask for one restart, as with every update. Server 0.19.0.

## 2.9.0

- **Nives can read what an automation does.** Ask what an automation does and it reads the triggers, conditions and actions rather than working from the name. When you ask for a change, it reads the automation first and keeps everything you did not ask to change.
- **Parts of an automation you have not exposed stay out of reach.** If part of an automation names something you have not exposed to Assist, or selects a device or area, Nives tells you it can't see that part and won't replace it. You can edit that part in Home Assistant, or expose those devices and ask again. Home Assistant's automation editor often selects devices, so expect this on automations you built by hand.
- **Changing an automation keeps all of its settings.** That includes settings Nives has no field for, such as variables and the limit on parallel runs. If you asked Nives to change an automation that uses them before this update, it's worth checking they are still there. Automations built from a blueprint can't be changed through Nives. It tells you so, and you can edit them in Home Assistant.
- **Steadier answers on follow-ups.** On newer models such as Claude Haiku 5.5, a follow-up or a simple thanks could make Nives take back a correct answer or look everything up again. It now stands by what it checked, and looks again when you ask it to or when something may have changed.
- With your own Anthropic key, Claude Haiku 5.5 sometimes sent an automation's triggers as text rather than as a list. Nives now accepts both.
- Before release, reading and changing automations were checked with real requests on Claude Haiku 5.5 with an Anthropic key against a test setup, and reading was checked on a real Home Assistant with 26 automations, with changes blocked. Nives Cloud was not part of that test, so if changing an automation behaves differently for you, tell us and we'll be happy to help. No settings to change. Home Assistant will ask for one restart, as with every update. Server 0.18.0.

## 2.8.10

- **Nives now learns from your conversations on the newest Claude models.** If you use your own Anthropic key with a model that thinks before it answers, such as Claude Haiku 5.5 or Opus 5.5, Nives now picks up the facts you tell it and remembers them. Other models and providers, and Nives Cloud, work as before.
- The libraries Nives uses to reach the model providers are updated, including the move to version 1 of Anthropic's library and the newest version of the Claude API. Before release, a streamed reply with device lookups, a follow-up question, an image and memory were each checked with real requests on Claude Haiku 4.5 and 5.5, not only with the automated tests. Those requests went through an Anthropic-compatible service rather than straight to Anthropic, so if your own key behaves differently after this update, tell us and we'll be happy to help. No settings to change. Server 0.17.9.

## 2.8.9

- **The add-on's image now checks everything it downloads while it is built.** Each file it fetches (the memory engine, its language model, the process supervisor and a helper library) is compared against a known fingerprint before it is used, and Node.js now comes from NodeSource's signed package repository instead of a setup script. A tampered or swapped download stops the build instead of reaching your Home Assistant. Nothing changes in how Nives behaves. Home Assistant will ask for one restart, as with every update. No settings to change. Server 0.17.8.

## 2.8.8

- **Security housekeeping in the libraries Nives uses to read incoming requests.** Fixes were published last week for three of them. Two could let a crafted request stop the add-on, and one could use a lot of memory on a very large request. The way Nives uses them, none of the three applies since 2.8.7, so on 2.8.7 this is housekeeping. If you are still on 2.8.6 or older, this update closes a way for a crafted request to stop the add-on.
- The setup step that adds Nives to Home Assistant now handles missing add-on details explicitly. Home Assistant will ask for one restart to load the updated integration. No settings to change. Server 0.17.7.

## 2.8.7

- **Runs on Node.js 24.** Node.js 22 gets security fixes until April 2027 and Node.js 24 until April 2028, so Nives moves now rather than in a hurry later.
- **Compressed requests are refused.** Nives no longer unpacks a compressed request body; it answers with an error instead. Home Assistant never sends one, so nothing changes for you, and a flaw like the one fixed in 2.8.6 can no longer be reached through a request body.
- The libraries Nives uses to reach the model providers are updated. Before release, a spoken Slovene question was transcribed, answered with a device lookup in a streamed reply, and a Slovene reply was spoken, each with real requests on Node.js 24, not only with the automated tests. No settings to change. Server 0.17.6.

## 2.8.6

- **Security update: Node.js 22.23.4.** Nives now runs on the October 21 Node.js security release. The most serious fix is in how Node.js unpacks Brotli-compressed data, which a crafted request to the add-on could have used to run code inside it. The release also updates the certificates Node.js trusts, following the eMudhra certificate authority compromise. Please update; there are no settings to change. Server 0.17.5.

## 2.8.5

- The libraries Nives uses to reach the model providers and to run its own web server are updated. Before release, a streamed reply with a device lookup, the add-on's own request handling, and a spoken Slovene reply were each checked with real requests, not only with the automated tests. Server 0.17.5.

## 2.8.4

- **Expose something and ask again, and it works straight away.** When Nives says it cannot use something because you have not exposed it to Assist, the natural next step is to expose it and ask again. Nives used to check your Expose list only every 30 minutes, so the second request could be refused too. It now checks the list again before saying no, and keeps it fresh to the minute, so the second request goes through. The room map still catches up within 30 minutes. Server 0.17.4.

## 2.8.3

- **Announcements no longer need the voice exposed, only the speaker.** A spoken announcement names two things: the voice that speaks and the speaker it plays on. Home Assistant does not expose voices to Assist by default, so Nives now uses any voice, including its own, without asking you to expose it. The speaker still has to be exposed, whether you ask Nives to say something now or set up an automation that announces at a set time, and so does every speaker you ask Nives to group together.
- **Entity names written with capital letters are checked against what you have exposed, too.** Home Assistant treats `Light.Hall` and `light.hall` as the same entity, and the exposure check from 2.8.2 now reads them the same way, in scenes, groups and the automations Nives writes for you. Server 0.17.3.

## 2.8.2

- **Automations Nives writes for you now stay within what you have exposed to Assist.** Since 2.7.0 Nives reads and controls only the entities you have exposed, and the automations it writes now follow the same rule: what an automation watches and what it controls must be exposed. If an automation you ask for needs something you have not exposed, Nives tells you before it shows you the automation to confirm, so you can expose it and ask again. It names devices one by one rather than selecting a whole room or device in one go. Scenes and groups Nives sets up for you follow the same rule. Automations you wrote yourself are left as they are, and Nives can still rename or retime them. Turning off **Limit Nives to exposed entities** lifts the limit here too. Server 0.17.2.

## 2.8.1

- **Mistral AI is now a Bring Your Own Key provider.** Choose `mistral` as the Provider and paste a key from console.mistral.ai. The Model is optional: left empty, Nives uses `mistral-small-latest`. Use a Mistral model that supports function calling, for example Mistral Small or Medium, or Ministral. Two things to know: on Mistral, **Thinking Effort** works as `none` only for now, and any other value is left out, with a line in the add-on log saying so; and as with every Bring Your Own Key provider, your requests go straight from your Home Assistant to Mistral. The documentation has a short Mistral section with the models and the known limitations. Thanks to @Blend0963 for the request (#104). Server 0.17.1.

## 2.8.0

- **A new Slovene voice that sounds like a person.** Under **Voice** you can now pick `slovene_female_premium`, a woman's voice that reads replies with the rhythm and emphasis of a native speaker. We listened to a dozen candidate voices on sensor readings, room names and everyday replies and kept the one that put the stress on the right syllable in every test; a man's voice of the same quality will follow when one passes the same test. It costs about twice as much per reply as the standard voices, which is still a fraction of a cent. The standard `slovene_female` and `slovene_male` voices stay as they are. Pick the voice, restart the add-on, and Nives speaks with it in your Assist pipeline as before. Server 0.17.0.

## 2.7.1

- **Spoken replies read as normal text again.** With a Slovene voice, measurements such as PM2,5, CO2 or VOC were written into the reply the way they are pronounced ("Pe em dve celi pet"), so they sounded right but were hard to read in the Assist chat log and the app, where the same reply is displayed. The reply now keeps the usual spelling, and the voice is given the letter names separately, so what you read says "PM2,5" and what you hear is unchanged. Server 0.16.1.

## 2.7.0

- **Nives now reaches only what you have exposed to Assist.** Until now the room map followed your choices under Settings, Voice assistants, Expose, but Nives could still look up and control any entity in the house by name. From this version it reads and controls only the entities you have exposed, the same way Home Assistant's own assistant does. Two things to know: an exposed group still controls all of its members, and anything you expose while Nives is running is picked up within 30 minutes, or straight away after restarting the add-on. If an automation you ask for needs something you have not exposed, for example your person entity for "when I come home", Nives will say so; expose it once and ask again. The automations Nives writes for you are not limited by this yet. If you prefer the old behaviour, turn off the new **Limit Nives to exposed entities** option.
- **One memory for the whole household.** Something you tell a voice satellite is now also known when you type in the app or on the dashboard, and the other way round. Earlier versions gave each Home Assistant user a memory of their own, so the first time this version loads, Nives copies those memories into the shared one, skipping anything it already knew and leaving the originals in place. If you would rather each person had their own memory, turn off **Shared memory** under Settings, Devices & services, Nives, Configure, where you can now also rename the memory. If a request ever lands on an empty memory while another one holds facts, the add-on log now says so. Thanks to @alcohen83 for the report (#65).
- **Finds your devices even when accents get in the way.** Asking for "garaža" finds a device named "Garaza vrata", and the other way round works too. The room map the assistant sees now shows each device's friendly name next to its technical id, so it can match what you say to the right device, including ones with cryptic ids.
- **Works with more AI services that speak the OpenAI format but send their replies a little differently.** With some of them, a request to check or control a device was quietly skipped, or two lookups asked for at once were merged into one; both now work as expected. There is also a new optional setting, **Thinking Effort**, which sets how much the model thinks before it answers. A lower setting gives faster, cheaper answers, which you notice most with voice; leave it empty to keep the model's default.
- Dependency updates. The first three items were contributed to the open-source home-mind project by @PeterLinuxOSS and carried over here with thanks. Server 0.16.0.

## 2.6.10

- The libraries Nives uses to reach the model providers are updated, so newly released models and endpoints keep working. Before release, speech-to-text and chat were each checked end to end with real requests, not only with the automated tests. Bundles server 0.15.22.

## 2.6.9

- **When speech-to-text mangles a command, Nives asks instead of guessing.** Short spoken commands sometimes arrive garbled, "prižgi luči v kuhinji" turning into "prižgelo ci je v kuhinji". Nives used to take those literally and answer as if you had told her something ("a light came on in the kitchen"), switching nothing. Now she recognises the command it most likely was and asks one short question, "Naj prižgem luči v kuhinji?", and acts on your "da". Clear commands still happen straight away, without a question.
- **Nives no longer plays along with devices you don't have.** Asked for "neonske luči" in a kitchen with no neon lights, she says so and offers the lights you do have, instead of switching something else on and calling it by the name you used. Bundles server 0.15.21.

## 2.6.8

- **Speech-to-text works again.** Since 2.6.6, every spoken request came back as if nothing had been said ("No text recognized" or "speech-to-text failed"), and the low-balance heads-up could not check your balance. An updated library had changed how the add-on reads compressed replies from the services it talks to. That library is back on the version that works, and a new check now catches this kind of change before it can ship. Please update if you use Nives by voice. Bundles server 0.15.20.
- The Voice setting and the documentation now mention that Nives is offered as a Text-to-speech choice only when the assistant's own **Language**, at the top of its settings under Settings → Voice assistants, matches the voice. An assistant first created in English keeps that language even if you later set its speech-to-text to Slovene.

## 2.6.7

- **Transcription rides out a busy moment instead of failing.** When the transcription service was briefly overloaded, a spoken request could end in "speech-to-text failed" and you had to say it again. Nives now waits a few seconds and tries again, up to three more times, before giving up. You may notice a short pause on those occasions, and in most cases the request then goes through.
- **Every transcription is recorded in the add-on log**: how long you spoke, which language was expected, how long it took, how many tries it needed, and what was heard (the words themselves appear when Log Level is set to debug). When voice does not do what you meant, the log now shows whether it heard you wrongly or heard nothing at all. Bundles server 0.15.19.

## 2.6.6

- New Nives Cloud sign-ups are paused for now. The add-on's settings and documentation say so instead of pointing to a checkout. Keys you already have keep working exactly as before, top-ups included, and Bring Your Own Key is free and the way to start today.
- The libraries Nives uses to reach the model providers are updated, so newly released models and endpoints keep working. Bundles server 0.15.18.

## 2.6.5

- **Every setting under Nives Cloud and Bring Your Own Key now has its proper name and explanation.** The Configuration tab was showing the bare internal names there, like `api_key` and `transcription`, with nothing underneath to say what they do. They now read "Nives API Key", "Transcription", "Provider" and so on, each with its description, including the note that turning on Transcription sends the audio of your spoken requests to be transcribed.
- **API keys are hidden on the Configuration tab.** Both the Nives API Key and the key for your own provider now show as dots, with an eye icon to reveal them, so a screenshot of your settings no longer shows the key. Nothing changes for keys you have already saved.
- **The Voice setting explains itself.** For English and most languages, leave it on "off": Nives then answers in the voice your Assist pipeline already uses, such as Piper or Home Assistant Cloud. Pick one of the voices only when Nives offers a better one for your language, which today means Slovene.

## 2.6.4

- **Asking for two automations at once now gets you both.** A request like "cool the bedroom above 22 °C and switch it off again at 20" needs a pair of automations, and some models create the two at the same instant. When that happened, Home Assistant could keep only one of them while Nives told you both were in place. Each new automation now gets its own identity however quickly they arrive, so both are saved. If you set up a pair like this before, it is worth opening Settings → Automations to check both are there. Bundles server 0.15.17.

## 2.6.3

- **Security housekeeping.** A library behind the add-on's web server had a critical advisory raised against it, and it is now updated. Nives was not exposed to it: the flaw only shows up when a server is configured to trust a proxy using one particular way of writing an address range, and Nives never sets that at all. The new version refuses that notation outright, so it stays closed if the setting is ever added later. Bundles server 0.15.16.
- The libraries Nives uses to reach the model providers are updated, so newly released models and endpoints keep working.
- The documentation now says plainly that Nives is in early access.

## 2.6.2

- **Security fix.** A crafted request could tie Nives's server up completely and stop her answering anything, using nothing but a malformed upload field name. The upload endpoint now rejects those, and the underlying library is updated. Nives had the updated library already, which is exactly why this needed doing: the update alone does not close it unless the limit is also set. Worth updating if your Home Assistant is reachable from outside your network. Bundles server 0.15.15.

## 2.6.1

- **Large homes get their rooms back.** If you have a few thousand entities, Nives could not read your home's layout at all — the log said `Template output exceeded maximum size of 262144 characters` — so she did not know which room anything was in. She now reads the layout in smaller pieces, and asks Home Assistant only for the kinds of entity she actually uses, so it works however large your home is. Bundles server 0.15.14.

## 2.6.0

- **Nives can speak, in a voice that is actually Slovene.** Choose a **Voice** in the add-on's Configuration tab and Nives appears as a **Text-to-speech** option in your Assist pipeline (Settings → Voice assistants), reading her replies aloud. Two voices to start with, one female and one male, both native Slovene rather than a foreign voice sounding out the words — the difference is not subtle, and it is what took so long to find. Replies come back in about a second. Speaking is paid from the same balance as your conversations and is off until you pick a voice. More languages will follow as each one is tested; a voice ships only when it is genuinely good enough in that language.
- Because a voice speaks one language, Nives now offers herself for speaking only in that voice's language, instead of accepting any language and reading it with the wrong sounds.
- **Nives speaks about herself in the right grammatical gender.** Slovene and many other languages — Croatian, Czech, Polish, Russian, Hebrew, Arabic among them — change the words a speaker uses about themselves depending on whether the speaker is a woman or a man. The voice you choose now settles that, so the male voice says "Ugasnil sem" and the female one "Ugasnila sem", in the written reply as well as the spoken one. This also holds when you have given Nives a personality of your own in Custom Prompt: the voice decides, because the voice is what you hear.
- **Measurements are spoken the way you would say them.** A voice reads what is written, and it cannot bend a word to fit the sentence, so anything abbreviated came out wrong: "12,7 kWh" was spoken as "kilovat ura", "8,6 µg/m³" lost the micro and the cubic entirely, "60%" became "šest nič", and "VOC 156." was read as an ordinal, "sto šestinpetdeseti". Replies now write units and abbreviations as words, and whole numbers are spelled out on the way to the voice while the text you see keeps its digits. Temperatures and percentages keep their symbols, because those two the voice already says correctly.
- Fixes a bug in the app's speech endpoint that predates the voice: it never asked for an audio format, so with some providers it returned raw audio labelled as MP3 and played as noise.
- Bundles server 0.15.13.

## 2.5.16

- **Faster first words on Nives Cloud.** Each reply is a few short round trips to the model, and most of every round trip is waiting for the first token. The managed service now routes each request to whichever provider is answering fastest at that moment, rather than to the cheapest, which in tests cut that wait by a quarter to a half. Follow-up turns in one conversation also stay on the provider that already holds the conversation's prompt in its cache. Bring-your-own-key setups are unaffected.
- The add-on log now shows, for every model turn, which provider served it and how much of the prompt came from cache, next to the token counts and the duration. Bundles server 0.15.12.

## 2.5.15

- **You can see Nives working.** Until now the Assist dialog showed nothing until the complete answer arrived, and for a question over a week of sensor history that could be forty seconds of blank screen with no way to tell thinking from crashed. The answer is now written into the dialog as Nives produces it. And when a question is going to take a while, which Nives knows the moment the model asks for a day or more of history or for several sensors at once, a short heads-up appears within a few seconds, in your language, saying what she is reading. A quick request such as turning off a light gets no preamble, only the result as before. On a voice satellite the heads-up is shown but not read aloud; only the answer is. This needs Home Assistant 2025.3 or newer; on older versions the reply still arrives in one piece. **Restart Home Assistant once after this update.**
- The add-on log now records how long each model turn took, next to the token counts, so a slow answer can be traced to the model or to Home Assistant. Bundles server 0.15.11.

## 2.5.14

- **One yes is enough again.** Asking Nives to set up a one-off reminder could turn into a loop: every "yes" produced another preview and nothing was ever created. Two things were behind it. Nives recognises a confirmed automation by its name, and the model kept rewording the name between the preview and the confirmation ("Close bedroom window for VOC test", then "Reminder to close bedroom window for VOC test"), so each confirmation looked like a new request. Nives now treats a reworded name as the same automation when the words clearly match, while still keeping two genuinely different automations, such as an on/off pair, apart. And when a confirmed automation was rejected by Home Assistant because of a badly formed time, the confirmation was spent, so the corrected retry was previewed again; the confirmation now survives a failed attempt, and the retry applies at once. The model is also told that a time trigger takes a time of day only, with the date going in a condition, which is the mistake that triggered the rejection.
- **Routine dependency update.** The library that checks the add-on's configuration and incoming requests moves to its next major version. Nothing changes in how Nives works. Bundles server 0.15.10.

## 2.5.13

- **The room map now contains what you exposed to Assist, not every entity in the house.** Nives keeps a map of your floors, rooms and their entities and sends it with every request. Until now that map listed everything Home Assistant knows about, and on a well-equipped home most of it was configuration and diagnostic entities nobody asks an assistant about, which made every request bigger and slower than it needed to be. Home Assistant already holds your own answer to what an assistant should see: the entities you exposed under Settings, Voice assistants. Nives now builds the map from that list, the same one Home Assistant's own assistant uses. When the list cannot be read, or you have exposed nothing, the map falls back to the entity types people ask an assistant about, so it is never empty. Nives can still find and control any entity by name; only the map changed. Two new optional settings, **Room map from exposed entities** and **Room map entity types**, let you turn this off or choose the types yourself; `all` restores the previous behaviour. Config-style entities such as buttons, numbers and selects are no longer in the map unless you expose them or list their type. This work was contributed to the open-source home-mind project by @PeterLinuxOSS and is carried over here with thanks. Bundles server 0.15.9.

## 2.5.12

- **Forecasts, calendars and to-do lists are now within reach.** Some Home Assistant services answer with data instead of changing a device: the weather forecast, calendar events, to-do items, media search. Home Assistant expects such a call to say up front that it wants the answer, and Nives now does that on its own, using Home Assistant's service catalog to tell which services return data. "Will it rain tomorrow?" is answered from the forecast your weather integration provides rather than from today's cloud cover. Ordinary device commands are sent exactly as before. Thanks to @alcohen83 for the report and the interim recipe (#64). Bundles server 0.15.8.

## 2.5.11

- **Routine dependency housekeeping.** Updates to the SDKs the server uses to talk to AI providers, the HTTP and upload libraries behind its network calls, a type definition for the database library, and the build tool that assembles the add-on image. Nothing changes in how Nives works. Bundles server 0.15.7.

## 2.5.10

- **Questions typed on the phone get full-length answers.** Anything asked through the Assist dialog in the Home Assistant app was being treated as a spoken request, so it got the short spoken ceiling and the brief voice persona. Long analytical questions from the phone could not finish at all, and the reply said the model had run out of room. Nives now treats a request as spoken only when it comes from a voice satellite such as Voice PE, which is when the answer is certain to be read aloud. Speaking into the phone's microphone now gets the written ceiling as well, so a long spoken answer is read out in full rather than cut short. **Restart Home Assistant once after this update.** Server unchanged (0.15.6).

## 2.5.9

- **Works again on Home Assistant 2026.9.** After updating Core to 2026.9, Nives stopped answering in Assist with "Oops, an error has occurred", and the integration failed to load with `No module named 'voluptuous_openapi'`. Home Assistant 2026.9 no longer ships that library; it converts schemas with a different one. Nives now uses whichever one your Home Assistant provides, and if neither is present only the structured-output side of AI Tasks is affected, never the conversation agent. **Restart Home Assistant once after this update** so the updated integration loads; the add-on posts a notification to remind you. Server unchanged (0.15.6).

## 2.5.8

- **Questions about trends across days now get a real answer.** Ask Nives to look at a sensor over the past week and compare it with others, and she now receives every reading grouped by the hour, with the low, high and average for each, rather than a thin sample of individual points. A short spike that used to fall between the samples shows up as a high reading in the hour it happened. Presence sensors, switches and other on/off devices are summarised by the state they held longest in each hour and how often they changed. This is also lighter for the model per sensor, so it can afford to look at more of them in one go.
- **Nives tells you when an answer was cut short.** If a written reply runs out of room, it now ends with a short note saying so and what to try. Spoken replies get a one-sentence version. Until now the reply simply ended.
- **More room for long answers, and a setting for it.** The ceiling on one written answer has doubled again. A new **Maximum Answer Length** option in the add-on configuration lets you raise or lower it yourself; leave it empty and Nives chooses. Spoken answers are unchanged and stay short.
- **History lookups are lighter on Home Assistant.** Nives now asks the recorder for only the fields it uses, which trims the work Home Assistant does on a week-long question.
- For anyone reading the add-on log: a reply that hits its ceiling now logs the token breakdown, and at debug level every reply logs what it cost.
- Bundles server 0.15.6. Both the Cloud and the bring-your-own-key engines get all of the above.

## 2.5.7

- **Longer answers are no longer cut off mid-sentence.** Ask Nives to compare a few sensors or explain what it makes of an overnight reading and the reply can run long. The ceiling on a single written answer has been doubled, so those answers finish. Spoken answers are unchanged and stay short, because they are read out loud. If you run your own model and want a different ceiling, `OPENAI_MAX_TOKENS` now applies to conversations as well as to memory extraction, which is what it always said it did. Bundles server 0.15.5.

## 2.5.6

- **Follow-up questions keep their place in the conversation.** When something other than Home Assistant's own voice pipeline talks to Nives, such as a script, an automation, or a desktop client using the conversation API directly, every message now continues the same conversation instead of beginning a new one. Answering "yes" to a question Nives has just asked now does what you expect, and the two step confirmation for creating an automation can be completed from those callers as well. Voice and the Assist dialog always supplied a conversation of their own and are unchanged.

## 2.5.5

- **Nives can do the listening now, too.** Home Assistant needs a speech-to-text engine to turn what you say into words before Nives can answer, and the engines that run on your own box tend to struggle with names — "Nives" especially — and with languages other than English. Switch on **Transcription** in the add-on's Cloud settings and Nives offers itself as a Speech-to-text choice in your Assist pipeline, transcribing what you say from the same balance your conversations already use. Listening costs a small fraction of what thinking does. Nives is told which language your pipeline speaks, so a short command in your own language is understood rather than guessed at.
- Transcription is **off unless you switch it on**, and the reason is worth stating plainly: with it off, only your written request goes to the cloud; with it on, the audio of what you say is sent to be transcribed as well. Turn it back off and Nives steps out of the Speech-to-text list on its own, handing your pipeline back to whichever engine it used before. Bundles server 0.15.4.

## 2.5.4

- **Nives keeps to your language, even on one-word messages.** A quick "tv", a number, a bare "ok" — a message that short doesn't say what language you're speaking, so Nives now treats it that way: she keeps answering in the language of the conversation, in a home where devices and rooms may be named in another language entirely. The moment you genuinely switch languages, she follows.
- **Short follow-ups stay on topic.** Ask about the TV, then follow with "what about now?" — Nives re-checks the TV and gives you the fresh answer, rather than asking which of the evening's topics you meant. She'll only ask when her last reply really did cover several things at once. Bundles server 0.15.3.

## 2.5.3

- **Routine dependency housekeeping.** The database library that keeps your conversation history moves to its next major version — the update set aside in 2.4.20 now ships with everything Nives needs built in, and it brings a newer SQLite along. Also updated: the SDKs the server uses to talk to AI providers, and a few build-time tools. Nothing changes in how Nives works.

## 2.5.2

- **Call her by name — even when the microphone doesn't.** Speech-to-text often turns "Nives" into a sound-alike: "News, what's the temperature in the living room?" The request itself always worked, but the name deserved better. When a voice request opens with one of these mishearings, Nives now recognizes it as her name, answers exactly as if it had been heard right, and never bothers you about it. Words in the middle of a sentence keep their ordinary meaning — asking to add knives to the shopping list is still about knives. Bundles server 0.15.2.

## 2.5.1

- **Automations and service calls can now message Nives without a conversation id.** Calling `conversation.process` on the Nives agent without a `conversation_id` — the natural way to use it from an automation or script — was refused before the model ever saw it, with a misleading "couldn't reach the server" reply. It now just works. Voice and the Assist dialog were never affected. Thanks to @alcohen83 for the pinpoint report (#63).
- **Error replies now say who actually failed.** When the Nives server answers a request with an error, the reply now says so — with the HTTP status — instead of suggesting the server was unreachable, and the add-on log carries the server's own explanation of what it objected to. Connection problems still say "couldn't reach".
- **Repeat turns got cheaper: the unchanging parts of the prompt can now be cached.** With every message, Nives sends the model your home's layout and device capabilities so it always knows your home. Those now sit ahead of the parts that change each turn (timestamps, retrieved memories), so providers that cache prompts can reuse them between turns instead of billing them again on every "turn off the kitchen light". Measured on an Anthropic key with a mid-size home, repeat turns went from about a third of the prompt cached to ~99% — same content, same answers, noticeably cheaper. The bigger your home, the more this saves. Thanks again to @alcohen83 (#66). Bundles server 0.15.1.

## 2.5.0

- **Nives now warns you before your balance runs out.** If you use Nives with a key from nives.house, the add-on keeps an eye on the remaining balance and, when about three days of typical use are left, posts a Home Assistant notification inviting you to top up. If the balance does run out, a clearer notification says so. Once you top up, both clear on their own and Nives carries on where it left off — nothing to configure, nothing to restart. If you bring your own key, nothing changes: Nives only watches nives.house balances.
- **Nives says it plainly when it can't answer for lack of balance.** If a reply is refused because the balance is used up before the warning could reach you, Nives now tells you it's out of balance right in the conversation and points you to nives.house — or to your own provider's account, if you bring your own key. Bundles server 0.15.0.

## 2.4.24

- **Bring-your-own-key now works with OpenAI's newest models.** Pointing Nives at GPT-5 or the o-series with your own OpenAI key failed before the model ever got a chance to answer: those models renamed the setting that limits how long a reply may be, and Nives was still sending the previous name. Nives now asks the endpoint which name it expects and remembers the answer, so the setting arrives correctly everywhere — OpenAI's newest models, OpenAI's older ones, and every other OpenAI-compatible endpoint Nives supports, local models included. There is nothing to configure, and setups that already worked are untouched. Thanks to @Kristofer-KNE for the report (#60).
- **A clearer explanation when a thinking model runs out of room.** Models that reason before they answer spend the same reply-length budget on that reasoning, so a long deliberation can leave nothing over for the answer itself. When that happens, Nives now tells you exactly that and suggests a non-reasoning model or a lower reasoning effort, rather than pointing you at the size of your prompt.

## 2.4.23

- **There is now exactly one place to set the assistant's personality.** Until now there were two Custom Prompt fields — one in the add-on's Configuration tab and one tucked behind the Nives integration's Configure button — and whichever was set in the second silently won. Fill in one while something sat in the other and your prompt did nothing, with no hint as to why. The integration field is gone; the add-on's Configuration tab — where your keys, logs and updates already live — is now the single home for the personality, and what you write there is always what runs. If your prompt lived in the integration field, move it over once (Settings → Apps → Nives → Configuration, then restart the add-on when asked) — and asking Nives to change its name will point you to the right place too.
- **Restarting after an update is now one click.** When an update needs a Home Assistant restart to finish, Nives now files a "Restart required" repair under **Settings → Repairs** — the same way HACS asks — and its Submit button restarts Home Assistant for you, right there. Until now the reminder was a notification that left you to find Settings → System → Restart yourself. Nothing restarts on its own: the repair waits, Nives keeps working on the previous version in the meantime, and the restart happens only when you click Submit. A fresh install still uses the notification (the repair machinery only becomes available once the integration is running), and so will the first update you install after this one — from the next update on, the repair takes over and the notification is dismissed automatically.

## 2.4.22

- **Nives no longer keeps notes about what it has forgotten.** Ask it to forget something and the memory goes — but the asking was itself memorable, so Nives could store a *new* memory about the forgetting: "you no longer want your canary word remembered", "you confirmed deletion of the bedroom cooling automation". Each one is harmless on its own, they quietly accumulate, and they come back when you ask Nives what it remembers about you — where a note saying something isn't remembered is a peculiar thing to be told. Nives now stores nothing at all about a forget. Notes of this kind already in your memory are cleared by the routine tidy-up that runs shortly after the add-on starts, so they should be gone on their own once you've updated — nothing for you to do.

## 2.4.21

- **Nives now says which personality setting it's actually using.** There are two places to put a custom prompt — the add-on's own Configuration tab, and the Nives integration's Configure screen in Home Assistant — and if both are filled in, the integration's one wins. Nothing ever said so, so a perfectly good prompt could sit in one field doing nothing while the other quietly took precedence, with no way to tell from the outside. The add-on log now names the prompt in effect and where it came from, and says plainly when the other one is being overridden. If a personality ever seems to be ignored, that line is the first place to look.

## 2.4.20

- **Routine dependency housekeeping.** Updates to the OpenAI SDK the server uses for OpenAI-compatible endpoints, the HTTP library behind its network calls, and two build-time tools. Nothing changes in how Nives works. (A proposed update to the database library was set aside for now — that release shipped without the ready-built files Nives needs, so it stays on the current version until they return.)

## 2.4.19

- **Ask Nives to change its name, and it now tells you where to do it.** Its name and personality come from its instructions rather than from anything it remembers, so asking it in conversation to forget its name or become someone else was never going to work — and until now it didn't know that either, so it would try, find nothing, and leave you none the wiser. It now says so plainly and points you at the "Custom system prompt" field under Settings → Devices & services → Nives → Configure, which takes effect right away. Write just the personality you want there ("You are HAL 9000, the calm and precise computer from 2001: A Space Odyssey") — whatever you put in replaces its identity completely.

## 2.4.18

- **Memories are only ever deleted from a real conversation with you.** Forgetting has always asked you to confirm first, but a request arriving outside a conversation — such as one made by an AI Task, including tasks that look at camera images — had no one to ask, and went ahead. Those requests are now declined outright, so a memory can only be removed after you've been shown it and agreed.
- **Changing a remembered number now sticks.** "Forget that I like the bedroom at 21 at night — make it 23" removes the old setting and remembers the new one. Values like temperatures, times and thresholds were short enough that the new version looked like the old memory returning, so it wasn't kept.
- **Swapping a memory for a new version now keeps the new one.** You can say "forget that my canary word is bumblebee — it's now honeybee" in a single breath, and Nives forgets the old memory and remembers the new one. When the two versions differed by only a single word, the new one could look so much like the memory just forgotten that Nives set it aside to avoid re-learning what you'd asked it to drop — so the old fact went and the new one wasn't kept. It now looks at which words actually changed rather than how alike the two sentences are, so a swapped value is saved while a genuine repeat of the forgotten memory is still ignored.

## 2.4.17

- **Nives now knows its own name — and hands it over properly when you rename it.** Ask "what's your name?" and you'd always get "Nives", but that answer was really an educated guess: the name didn't actually appear anywhere in Nives's own instructions, so it was inferring it from the label it puts on automations it creates. That worked perfectly until you used the Custom Prompt to give it a different personality — one line of yours was up against a label the model saw several times over, and smaller models kept drifting back. Nives is now told its name outright, and that label is described as what it is, so a Custom Prompt like "You are HAL 9000, the calm and precise computer from 2001" replaces it cleanly and stays replaced. Checked on a small local model as well as the Cloud one. (Thanks @pitzoid for sticking with this in #54.)

## 2.4.16

- **You can now simply ask Nives to forget something.** Say "forget that my name is Alex", "delete the memory that I prefer 21 degrees", or "that's not true anymore", and Nives quotes the exact memory back to you and waits for your yes before anything is removed — the same confirm-first flow it already uses for automations. Nothing is ever deleted on the first ask, and if several memories could match, Nives lists them and asks which one you mean rather than guessing. Until now memories could only be removed outside the conversation, so "forget that…" had nowhere to go (thanks @pitzoid for raising it in #54).
- **Replacing something works in one breath.** "Forget that my name is Alex — my name is now HAL 9000" removes the old memory and remembers the new one, without the old one quietly finding its way back from the same conversation.
- **It only ever forgets what you name.** Nives won't sweep through your memories, and "don't forget to water the plants" is still a reminder, not a deletion. If it can't find what you're describing, it says so instead of removing something that merely looks similar.

- **Nives can no longer learn its author's name as yours.** The internal instructions Nives uses when deciding what's worth remembering contain a couple of example facts, and those examples used a real name — the developer's, as it happens. Most models read them purely as formatting samples, but a small local model can occasionally copy an example straight into your real memory, leaving you with an assistant quietly convinced your name is Jure (thanks @pitzoid for the wonderfully strange find in #54). The examples now use neutral placeholder names. If a stray "Jure"/"Hoornet" fact already made it into your memory, #54 has the steps to remove it.

## 2.4.14

- **OpenAI SDK updated to the new major version (v7).** This is the library the server uses whenever Nives talks to an OpenAI-compatible endpoint — Nives Cloud, BYOK OpenAI, Ollama, and the optional Whisper/TTS voice services. Verified end-to-end before shipping: full test suite plus a live boot test covering streamed tool calls and fact extraction. No configuration changes needed and nothing changes in how Nives behaves.

## 2.4.13

- **Dependency housekeeping.** Routine update to the Anthropic SDK the server uses for Claude models (BYOK), plus a security fix in one of the add-on's build-time tools. Nothing changes in how Nives works.

## 2.4.12

- **Security update.** The HTTP library the add-on's server uses for its network requests (undici) is updated to a version that addresses five recently published security advisories, one of them rated high. Preventive housekeeping — nothing changes in how Nives works.

## 2.4.11

- **Nives no longer restarts Home Assistant on its own.** Until now, the add-on restarted Home Assistant right after installing or updating its companion integration, so the new version would load straight away. That restart could arrive without warning — and because Home Assistant goes down before it can answer the request, the add-on's own log sometimes reported it as refused and asked again, restarting twice in a row. From the outside that looked like Home Assistant crashing (thanks to @pitzoid for the report in #50 — that's exactly what it looked like). From this version, Nives simply leaves a notification in Home Assistant asking you to restart at a moment that suits you. Everything keeps working in the meantime, and the reminder clears itself once the restart happens.

## 2.4.10

- **Docs refresh: Nives Cloud is now one plan.** The README and add-on docs used to describe multiple Cloud plans differing by speed and model capability. Nives Cloud has since moved to a single plan with one carefully chosen model for everyone — kept current for you, swapped behind the scenes whenever a better one comes along. The docs now say exactly that. Nothing changes in the add-on itself, and BYOK is untouched.

## 2.4.9

- **Voice answers are now actually built for voice.** Nives has always had a voice mode — a tighter persona that answers the way you'd want something read aloud, briefly — but the add-on never told the server when a request came from a voice satellite, so spoken questions got the full written-chat treatment. Requests from voice devices (Voice PE and friends) are now flagged, and answers through the speaker get properly conversational. Typed chat is unchanged.
- The project README now answers the most-asked question — how Nives relates to its open-source sister project home-mind — with a proper side-by-side comparison.

## 2.4.8

- **Nives now answers in the language you ask in — reliably.** Until now it had no idea what language your Home Assistant is set to, and guessed from context; in a home full of, say, Slovenian device names, that could mean a Slovenian answer to an English question. The add-on now passes your Assist pipeline's language along as the default, while the language you actually write in always takes priority.
- **Edits to automations now say what they leave alone.** When Nives proposes a change to an existing automation, it now spells out which parts stay untouched — so a request it only half-addressed can't be presented as fully done.
- **A subtle automation trap is now caught before you confirm.** An automation with both a fixed-time trigger and a threshold trigger (say, "at 20:00" and "above 22°C") runs at the fixed time regardless of the threshold, unless the threshold is also a condition. Nives now warns about exactly this when proposing such an automation — and knows to add the condition in the first place.

## 2.4.7

- **Polish on 2.4.6's multi-automation support.** The assistant is now told explicitly that a request needing several automations means previewing them all together and creating them all after a single yes — so all models follow the flow 2.4.6 made possible, not just the ones that inferred it.
- **A safety net for edits.** If a requested change to an existing automation would strip away all of its conditions — for example leaving a cooling rule running no matter who's home — Nives now points that out before you confirm, instead of quietly applying it.

## 2.4.6

- **Fixes automations that were never created no matter how many times you said yes.** When a request needed two automations — "cool it when it's over 22, switch off when it's back to 20" — Nives would keep asking you to confirm and never actually create either one. It can now hold more than one pending change at a time, so a single yes creates both.
- **Nives asks once, not twice.** Confirming a new, changed or deleted automation took two rounds of "yes" where one was meant to be enough.
- **Nives stays in the language you're speaking.** It could drift into another language mid-conversation — most easily when your devices are named in a different language from the one you're chatting in, or after a short reply like "yes". Device and room names are left spelled as they are, in a reply written in your language.

## 2.4.5

- **Automations now account for everything you asked for.** If you describe several things at once — "when I'm home", "between 20:00 and 22:00", "and switch it off again when it cools down" — Nives now either builds every part in, or tells you plainly which part it hasn't, before you confirm. It will no longer describe a condition that isn't actually in the automation.
- **"Turn it on when it gets hot, off when it cools down" now gets both halves.** That needs two automations, and Nives now says so up front and creates both, rather than offering to do the second one later.
- **A daily time check is now described for what it is.** An automation triggered at a set time looks at the temperature once, at that moment — it won't notice the room heating up half an hour later. Nives now points this out and offers to make it react to the temperature itself.
- Under the hood: the confirmation preview now spells out what an automation will *not* do — no conditions means it runs every time, regardless of who's home or what time it is.

## 2.4.4

- **Updates now finish without you having to restart Home Assistant.** When Nives updates, Home Assistant needs a quick restart to load the new companion integration. Nives was asking for that restart in a way it isn't permitted to use, so the request was always turned down and the update sat half-applied until you restarted Home Assistant yourself. It now asks the way it is allowed to, and 2.4.3's retries stay in place for the occasional moment when Home Assistant is briefly unavailable.
- Nives asks for nothing more than it already had — this is the same permission it uses to read your sensors and switch your lights, not a new one.
- If a restart still can't be arranged, the add-on log says exactly why and what to do, and Nives keeps working in the meantime.

## 2.4.3

- **Updates now finish on their own.** When Nives updates, Home Assistant needs a quick restart to load the new companion integration. The add-on asks for that restart itself — but if Home Assistant is still busy finishing the update at that moment, the request doesn't land, and the update stays half-applied until you restart Home Assistant yourself. Nives now waits until it has finished starting and asks again, a few times, so this sorts itself out.
- If it still can't get through, the add-on log says so plainly and tells you what to do. Nives keeps working either way.
- The add-on log now records exactly why a restart request was turned down, instead of only that it was.

## 2.4.2

- **The Nives API can be protected by an access token again — this time on existing installs too.** The add-on's API on port 3100 has until now accepted any request that could reach it, which meant anything else on your Home Assistant machine could talk to your assistant, control your devices through it, or erase what it remembers. It now uses an access token, generated on first start and kept on your own machine.
- **Nothing to set up, and nothing to redo if you were on 2.4.0.** The add-on leaves the token where its companion integration picks it up every time it starts, so new and existing installs are both covered. Home Assistant restarts once during the update.
- **Protection switches on at the following add-on start, not this one.** The add-on waits until the integration has confirmed it actually has the token before it starts requiring one. That extra step is deliberate: it makes it impossible for the add-on to lock out its own integration, which is what went wrong in 2.4.0. Until then it behaves exactly as before, and the add-on log tells you which state it's in.
- If the token can't be handed over at all, the add-on says so in its log and keeps accepting requests as before, rather than leaving you without an assistant.
- If you call the API yourself (a script, or the add-on's port exposed to your network), you'll need to send the token — see "API access (advanced)" in the documentation for where to find it. `/api/health` stays open so monitoring keeps working.

## 2.4.1

- **Fixes Assist not responding after updating to 2.4.0.** If you updated to 2.4.0 and Nives stopped answering ("Sorry, I couldn't reach the Nives server right now"), this release restores it. Update and it will work again — nothing else to do.
- What happened: 2.4.0 started requiring an access token on the add-on's API, and handed that token to the companion integration automatically. That works on a new install, but on an install that already existed the token never arrived, so the add-on refused its own integration's requests. The token requirement is switched back off while we deliver it a different way. Sorry about the disruption.

## 2.4.0

- **The Nives API is now protected by an access token.** Until now the add-on's API on port 3100 accepted any request that could reach it — which meant anything else on your Home Assistant machine could talk to your assistant, control your devices through it, or erase what it remembers. It now requires an access token, generated on first start and kept on your own machine.
- **Nothing to set up.** The add-on hands the token to its companion integration automatically, including on existing installs — Assist keeps working, and there's nothing to copy or configure. Home Assistant restarts once during the update so it picks up the change.
- If you call the API yourself (a script, or the add-on's port exposed to your network), you'll now need to send the token — see "API access (advanced)" in the documentation for where to find it. `/api/health` stays open so monitoring keeps working.

## 2.3.4

- **Clearer answer to "what actually gets sent to the AI?"** The Data & Privacy section now spells out exactly what stays on your machine (your memories and conversations, always) and what travels with each message so Nives can answer usefully (the relevant memories, your home layout, and anything it looks up). The previous wording said only your conversation text was sent, which undersold it — the same is true in Cloud and BYOK mode, and running a local model via Ollama keeps everything in the house.
- **Setup docs match how the add-on behaves.** Model is optional for Anthropic, OpenAI and OpenRouter but required for Ollama, and the Ollama base URL has a default — the configuration table now says so.

## 2.3.3

- **Confirmations are now tied to the specific automation.** If you ask for one automation, then change your mind and ask for a different one instead, Nives asks about the new one before creating it rather than treating your earlier request as already answered.
- **Long-running requests now always come back with an answer.** If a request keeps needing more information, Nives now wraps up and replies in words instead of continuing to work in the background — so you get a response, and it doesn't quietly use up your allowance.
- **More forgiving when a model replies imperfectly.** A garbled device command from the AI is now handled and retried instead of ending the whole request.
- **Long-term memory tidying now runs as intended.** The routine that clears out stale or low-value memories was only running for people who had chatted in the last day; it now covers everyone.
- **Clearer setup with your own API key.** If you choose OpenAI or Ollama and leave Model blank, Nives now picks a sensible default (OpenAI) or tells you exactly what to fill in (Ollama), instead of failing with a confusing "model not found".
- Memory-usage monitoring for the Shodh memory service now reports in the add-on log.
- Routine dependency and CI refresh for the bundled server (Anthropic and OpenAI clients, networking and request-parsing libraries). No change in behaviour — quiet housekeeping.

## 2.3.2

- Routine dependency refresh for the bundled server (Anthropic and OpenAI clients, networking library, and build tooling). No change in behaviour — quiet housekeeping.

## 2.3.1

- Routine dependency refresh for the bundled server (Anthropic and OpenAI clients, networking libraries, and build tooling). No change in behaviour — quiet housekeeping.

## 2.3.0

- **Nives can now look at images.** AI Task (`ai_task.generate_data`) accepts image attachments — e.g. hand it a camera snapshot and ask "is this expected?" and Nives reasons about what it sees, with your home's context. Great for smart, low-false-alarm camera/doorbell notifications. (Requires a vision-capable model — all Premium models and most Standard ones qualify.)

## 2.2.3

- **Fixed: editing an automation now keeps the parts you didn't change.** When you asked Nives to change one thing about an existing automation (e.g. its timing), the other parts (like its actions) could be dropped. Editing now preserves everything you didn't explicitly change.

## 2.2.2

- **Cleaner replies in Assist.** Nives now answers in plain text (no stray `*` / `**` markdown characters, which the Assist app showed literally) and refers to your devices by their friendly names instead of technical entity IDs — so responses read naturally on voice and on your phone.

## 2.2.1

- Security and dependency refresh for the bundled server (updated file-upload handling, the network client, and the Anthropic client, among others). No change in behaviour — quiet housekeeping.

## 2.2.0

- **Nives can now power AI Task automations.** Use the `ai_task.generate_data` action to get an answer — or structured data — reasoned with what Nives knows about you. For example, triage a motion or doorbell event into a priority level right inside an automation. (Text for now; image analysis is coming later.)

## 2.1.15

- **Nives now has its icon in the Integrations dashboard.** The integration ships its own brand icon and logo, so the "icon not available" placeholder is replaced with the Nives mark (on Home Assistant 2026.3 and newer).

## 2.1.14

- **Automations now use what Nives knows about you.** Ask for something like "turn on the lights every evening" and Nives uses *your* sense of evening (or your preferred brightness) instead of a generic guess — and if it doesn't know yet, it'll ask once and remember for next time.

## 2.1.13

- **Voice follow-ups now keep listening.** On Home Assistant Voice (and other Assist satellites), when Nives ends a reply with a question it now tells Home Assistant to reopen the microphone — so you can answer straight away without repeating the wake word. Thanks to the detailed community report that pinpointed this.

## 2.1.12

- **More reliable automation actions.** Nives now builds notification and device actions correctly even if the underlying details are phrased loosely — so creating an automation that messages your phone just works.

## 2.1.11

- **Creating an automation now reliably completes on your first "yes."** A follow-up fix to the confirmation flow so it no longer keeps re-asking after you've already confirmed.

## 2.1.10

- **Fixed: creating an automation could get stuck re-asking "shall I create it?" without ever creating it.** Confirming now reliably goes through — describe what you want, say yes, and the automation is created.

## 2.1.9

- **Nives always checks with you before touching your automations.** Creating, editing, or deleting an automation now reliably shows you exactly what it will do and waits for your "yes" first — so nothing in your setup changes without your say-so.

## 2.1.8

- **Edit automations just by asking.** Say *"change that to 22:00"* or *"have it also turn off the hallway light"* and Nives will update an automation it created — always with your confirmation first.
- **More reliable notifications.** When you ask Nives to set up an automation that messages your phone, it now confirms your real notification target before creating it — so those alerts reliably land where they should.

## 2.1.7

- **Nives can now manage the automations it makes.** Ask *"what automations have you set up?"* to see them, or *"delete the living room one"* to remove it — Nives always names the automation and checks with you before deleting anything.

## 2.1.6

- **New: Nives can create automations for you.** Ask for something like *"turn the porch light on at sunset every day"* or *"switch the office lights off at 23:00"* and Nives will set up the Home Assistant automation. It always checks with you before creating anything, and every automation it makes is named with a **"Nives: "** prefix so you can easily find — or tweak — it under Settings → Automations.

## 2.1.5

- Fresh new look: Nives now has its own icon and logo — a green snow-crystal mark you'll see in the add-on store and across nives.house. Same Nives under the hood.

## 2.1.4

- Routine dependency refresh for the bundled server (Anthropic client, esbuild, and supporting libraries). No change in behaviour — quiet housekeeping.

## 2.1.3

- Refreshed the documentation — a clearer guide to powering Nives (Nives Cloud vs bring-your-own-key) and updated setup instructions. No change to the add-on itself.

## 2.1.2

- Routine dependency refresh for the bundled server (Anthropic client + Node type definitions). No change in behaviour — quiet housekeeping.

## 2.1.1

- Routine dependency refresh for the bundled server (including the OpenAI client and test tooling) and the build's CI actions. No change in behaviour — quiet housekeeping.

## 2.1.0

- **Nives Cloud now manages your AI models for you.** Each plan maps to a curated set of models that we keep current behind the scenes — when we add or refresh a model, your add-on picks it up automatically, with nothing for you to install or configure. If a model is ever briefly unavailable, Nives moves on to the next one in your plan so your assistant keeps working. (BYOK mode is unchanged — you stay in full control of your own model choice.)

## 2.0.7

- Updated the bundled server's core libraries — including a major refresh of the underlying web framework and the AI client libraries — to keep Nives current and well-supported. Behaviour is unchanged; this is a quiet housekeeping release.
- Added an automated test suite that now runs on every change, so future updates ship with more confidence.

## 2.0.6

- Refreshed the bundled server's dependencies to pick up upstream security patches (uuid, express, and the transitive `qs` package). Nives behaves exactly the same — this is a quiet housekeeping release that keeps the image current.

## 2.0.5

- **More accurate "when did X start today?" answers.** Previously, asking when solar production or any rate/power/flow sensor started today could return a pre-dawn time (e.g. "4 AM") that was really just the inverter's idle current or sensor noise. Nives now ignores those near-zero readings and either cites when the value first crossed a meaningful fraction of today's peak or describes the ramp ("ramped up through the morning") — whichever fits the data better. Works the same way regardless of season, latitude, or sensor type.
- **Correct "today" range on history queries.** When the AI asked Home Assistant for "today's" data, it was using midnight UTC instead of your local midnight — so the first hours of your actual local day were missing from the query window. Nives now hands the AI your local midnight (in UTC form) directly, so "how much did the solar make today?" or "any motion since midnight?" line up with the day you're actually living in, regardless of your timezone.

## 2.0.4

- **Better answers for "how's solar production?", "when did X start?", and "any motion at the gate?" style questions.** Nives's system prompt now pushes the AI to search Home Assistant for entities before saying "I can't help" — so questions about systems that weren't in the initial cheat sheet (solar, energy meters, security devices, anything in HA) get answered after a quick search instead of being declined.
- **Smarter handling of "today's X" questions.** Nives now knows that the current state of a `*_current_power` sensor is the live reading, not the day's total — so asking "how much did the solar make today?" pulls daily history, not whatever the panels are doing right now.
- **No more "solar started at 4 AM" mistakes** on noisy sensors. Pre-dawn sensor noise on solar inverters or other cumulative sensors is now treated as noise — Nives picks a meaningful threshold or describes the ramp rather than naming the first non-zero reading.

## 2.0.3

- **Helpful error messages instead of "I received your request but got no response."** When the AI fails to produce an answer, Nives now tells you *why* — whether the response was cut off at the token limit, blocked by the provider's content filter, or the model just returned nothing usable. Previously every failure showed the same generic message regardless of cause, which made diagnosing problems frustrating. The new messages also point you at the specific setting to try next when one applies.
- **Two new advanced settings for BYOK users running picky local models** (Ollama / LM Studio etc.). If your fact extractor was silently returning nothing, you can now nudge it with `OPENAI_RESPONSE_FORMAT=json_object` (asks the provider for strict JSON output) and `OPENAI_MAX_TOKENS=2048` (raises the output budget). These are passed via the addon's "Server-level environment" config and only affect fact extraction — chat is unaffected. Defaults are unchanged, so existing setups behave the same.

## 2.0.2

- Fixed a history-lookup bug that prevented Nives from answering "today's solar production" style questions. When the AI included its local timezone (e.g. `+02:00`) in a history query, the request was silently rejected with a 400 from Home Assistant. Conversations that depended on history would then loop, give up, or fall back to less-accurate live readings. Queries about energy production, past events, and "when did X happen?" now resolve cleanly on the first try.

## 2.0.1

- Refreshed the bundled server's dependencies to pick up upstream security patches (multer, undici, and a few transitive packages). Nives behaves exactly the same — this is a quiet housekeeping release that keeps the image current.

## 2.0.0 — renamed to Nives

The add-on previously known as **HomeMind PRO** is now called **Nives**. Same product, same memory layer, same modes — new identity that's easier to address by voice and gives the add-on its own name (separate from the open-source `home-mind` project it grew out of).

**What changes for you:**

- **Clean install required.** Because the underlying add-on slug changed, v2.0.0 installs as a brand-new add-on alongside the older HomeMind PRO rather than replacing it. To switch over: install Nives from the same repository, copy your configuration across, then uninstall the old HomeMind PRO. Memories and conversation history don't carry across — you start fresh on Nives.
- **New home on the web: [nives.house](https://nives.house).** Cloud sign-up, your account dashboard, and these docs all live there now. The old `homemindpro.com` redirects to the new site, so any links you've saved keep working.
- **Same behaviour, new labels everywhere.** Cloud and BYOK modes work identically to v1. The integration domain, conversation agent name, s6 service names, and every UI string now read "Nives" instead of "HomeMind PRO".

About the name: *Nives* is a Slovenian female name, from Latin *nives* — "snows". Pronounced **NEE-ves**.

## 1.0.28

- More forgiving memory-layer parsing. The fact extractor now tolerates trailing text after JSON, single-fact responses (some AI models return either of those instead of strict JSON arrays), and a few related variants. If you've ever noticed the assistant not remembering something you clearly told it, this should reduce those misses.

## 1.0.27

- **Memory layer actually upgraded to Shodh-Memory v0.2.0.** v1.0.20's CHANGELOG announced this upgrade, but a build-configuration mismatch caused every CI build since then to keep shipping v0.1.91 in the actual image. This release corrects that — production now gets the v0.2.0 binary the codebase has been pinning all along. v0.2.0 brings entity salience, NER-based filtering, curvature-weighted retrieval, glacial exponential decay, and the MCP orphan-process fix. Existing memory data migrates automatically thanks to dual-decode (postcard + legacy bincode) on read paths — no user action needed.

## 1.0.26

- Behind-the-scenes maintenance update. No change to how the add-on works — Cloud and BYOK behave exactly as before.

## 1.0.25

- **Honest BYOK framing in docs and UI** — the README, DOCS, and HA config UI no longer suggest BYOK is easy or supported the same way Cloud is. "Easiest setup" framing is gone; Cloud is now explicitly the curated/supported path, BYOK is labelled best-effort. The DOCS BYOK section now leads with two upfront requirements: the selected model **must** support function/tool calling (or chat fails with the provider's "No endpoints found that support tool use" 404), and memory extraction quality varies by model. Users wanting deep local/Ollama setups are pointed at the open-source [home-mind](https://github.com/hoornet/home-mind) project, which is purpose-built for that. No code change — documentation and HA UI strings only. Driven by a real user mistaking BYOK as "just working" out of the box.

## 1.0.24

- **Stop executing time-anchored requests immediately** — when a user said "turn on the kitchen lights at 20h", the assistant was reaching for `call_service` right away and ignoring the time anchor, then offering to set up an automation through the HA UI as an afterthought. The system prompt now has a `SCHEDULED / RECURRING ACTIONS` section that tells the LLM not to `call_service` when the request includes a time anchor (`at 20h`, `every evening`, `tomorrow`, `daily`, `when X happens`), and instead acknowledge the scheduled intent and save it as a remembered preference until automation creation is supported. Honest about the limitation rather than papering over it. Added to both text and voice prompt variants.

## 1.0.23

- **Read Shodh's Hebbian `strength` field as confidence** — the recall path now uses `mem.strength ?? mem.importance` instead of just `importance`. `importance` is the value the client stored at write time; `strength` is the field Shodh updates on each recall hit per its LTP/Hebbian model. We were reading the static input back as confidence, which is why facts looked frozen at extraction confidence forever despite repeated use. Falls back to `importance` if Shodh's response shape doesn't include `strength`, so behavior is unchanged where the new field isn't present.
- **One-shot Shodh memory shape log** — the first recall after each process start prints `[shodh-shape] first recall memory keys` + full JSON, so the addon log shows exactly which fields Shodh returns (strength, access_count, last_accessed, …). Fires at most once per process; useful for any future debug session.

## 1.0.22

- **Protect frequently-used facts from cleanup** — the cleanup job now rescues facts with `useCount >= 3` from the low-confidence rule. A fact that has been recalled and used three or more times is load-bearing for the user even if its original extraction confidence was low (Haiku tends to land 0.25–0.35), so deleting it on the next sweep is exactly wrong. Pattern-based rules (transient state, device spec, command echo, too-short content) are not rescued — useCount cannot immortalize actual garbage. Closes the gap that v1.0.21's threshold drop only narrowed.

## 1.0.21

- **Fix silent fact-forgetting** — the cleanup job was deleting every extracted fact within 6 hours because the garbage filter treated any fact with `confidence < 0.5` as low-confidence and purged it. Real-world extracted facts (Haiku) consistently land around 0.25–0.35, so the facts layer would silently wipe itself every cleanup cycle even while the user kept telling the assistant things worth remembering. Threshold lowered from 0.5 to 0.2 in `fact-patterns.ts`. Pattern-based filters (transient state, device specs, command echo, too-short content) still run and catch the actual garbage.

## 1.0.20

- **Shodh upgrade v0.1.91 → v0.2.0** — entity salience, NER-based filtering, curvature-weighted retrieval, causal lineage inference, glacial exponential decay, and MCP orphan process fix. Read paths dual-decode (postcard + legacy bincode), so existing memory data stays readable and gradually converts to the new format on natural writes — no user migration step required.
- **Run Shodh in production mode** — the Shodh server now launches with `--production` + `SHODH_API_KEYS`, removing the "DEVELOPMENT mode" security banner that was printed on every boot.
- **Pre-seed ONNX Runtime in image** — Shodh v0.2.0's first-boot ONNX download writes a broken `libonnxruntime.so` that causes `expected OrtGetApiBase` panics on NER init. The Docker image now pre-installs ONNX Runtime v1.23.2 at Shodh's cache path with the correct symlink, so first boot is clean and NER works without a restart cycle.

## 1.0.19

- **Reasoning-model fact extractor fix** — strips `<think>...</think>` blocks (Qwen3, DeepSeek-R1, etc.) before JSON parsing, and raises the extractor's `max_tokens` budget 500 → 1000 so reasoning models don't run out of budget inside their thinking phase. Empty responses now warn cleanly instead of throwing. Fact extraction no longer silently fails when using reasoning models.
- **Hard fork declaration** — `server/` is no longer treated as a synced copy of `home-mind`. Documentation updated to reflect that HomeMind PRO and the OSS `home-mind` are independent products; a fix that belongs in both must be applied twice, with intention.

## 1.0.18

- **Fix recall** — facts that were saved to memory but not being returned on recall (e.g. "what's my passkey?" answered with "I don't know" even though the fact existed under `/api/memory/{userId}`). Retrieval now always pulls the user's tagged fact set; proactive-context results are merged on top as a query-relevance boost and deduped. Bundles home-mind-server v0.15.0.
- Raise `MEMORY_TOKEN_LIMIT` default 1500 → 3000 so more facts fit in the system prompt by default (prompt caching makes the extra tokens essentially free).
- Add `[recall]` debug log under `LOG_LEVEL=debug` for diagnosing recall issues.

## 1.0.17

- Restructure configuration into clear Cloud and BYOK sections — no more overlapping fields
- Fix all "Home Mind" references to "HomeMind PRO" throughout docs and UI
- Restructure DOCS.md with separate Cloud and BYOK setup guides

## 1.0.16

- Pre-download MiniLM-L6-v2 ONNX model into Docker image — Shodh now uses full semantic search instead of falling back to hash-based embeddings

## 1.0.15

- When monthly usage limit is reached, show a persistent HA notification and return a clear spoken message instead of a generic error

## 1.0.14

- Auto-restart HA Core after integration install/update so discovery works without manual restart

## 1.0.13

- Fix auto-update: keep integration manifest version in sync with add-on version

## 1.0.12

- Modernise integration for HA 2026: use runtime_data, ConfigFlowResult, typed HassioServiceInfo
- Fix device name showing as "Home Mind" instead of "HomeMind PRO"
- Fix error responses leaking internal details to voice/text output
- Remove broken is_voice heuristic

## 1.0.11

- Fix integration auto-discovery: add `hassio` field to manifest.json so HA Core routes Supervisor discovery to our config flow

## 1.0.10

- Fix Supervisor discovery: wrap host/port in `config` key per HA API spec
- Fix config_flow: skip connectivity check during hassio discovery (HA Core → add-on routing not available at config time)

## 1.0.9

- Bump bundled server to v0.14.0 (auto-detect language, OpenRouter attribution, Shodh v0.1.91, security hardening)
- Fix conversation agent entity name to "HomeMind PRO" in Assist

## 1.0.8

- Rename integration display name to "HomeMind PRO" throughout the HA UI

## 1.0.7

- Add GitHub Actions CI/CD — builds and pushes multi-arch images on every push to master
- Pre-built images published to `ghcr.io/hoornet/homemind-pro-{arch}` (amd64 + aarch64)
- config.yaml now references pre-built GHCR images — faster installs, no local Docker build on HA
- GHA build cache per arch reduces incremental build times

## 1.0.6

- Fix config validation error when `llm_base_url` is empty (HA rejects empty string as invalid URL)

## 1.0.5

- Add OpenRouter as a first-class LLM provider option (no more "openai" workaround)
- Cloud mode now talks to the model endpoint directly (replaces old metering proxy)
- Default model for OpenRouter: `anthropic/claude-haiku-4.5`
- Updated config descriptions with OpenRouter model ID examples

## 1.0.4

- Auto-install Home Mind HA integration on startup — no HACS required
- Bundled integration files are copied to `/config/custom_components/home_mind/`
- Auto-updates when a newer version is bundled
- Truly one-click install: add-on handles everything

## 1.0.3

- Fix HA API 401 errors — use Supervisor internal proxy (`http://supervisor/core`) instead of direct HA access
- Add-ons must route HA API calls through the Supervisor, not directly to `homeassistant:8123`

## 1.0.2

- Add diagnostics for Supervisor token injection
- Confirmed SUPERVISOR_TOKEN is present (112 chars) — issue was routing, not auth

## 1.0.1

- Fix Shodh startup failure — call `shodh server` binary directly instead of wrapper script
- Fix Dockerfile for HA Supervisor build context (clone server from GitHub at build time)
- Remove pre-built image reference (local builds only until CI/CD is set up)

## 1.0.0

- Initial release
- Bundles home-mind-server + Shodh Memory in a single HA add-on
- Two LLM modes: Cloud (managed proxy) and BYOK (bring your own key)
- Supports Anthropic, OpenAI, and Ollama providers
- Persistent conversation history (SQLite)
- Cognitive memory with semantic search (Shodh)
- Automatic HA integration via Supervisor API (no manual URL/token config)
- Memory leak watchdog for Shodh (auto-restart at 512MB RSS)
- Architectures: amd64, aarch64 (RPi4/5)
