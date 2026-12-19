# Nives server

The conversation server inside the [Nives add-on](../README.md): it answers Assist requests, controls Home Assistant through its API, and keeps the long-term memory. It began as a fork of [home-mind](https://github.com/hoornet/home-mind) and is developed here on its own.

To use Nives, install the add-on. This page is for working on the server by itself.

## Settings

Both ways below read a `.env` file. The least it needs:

```bash
HA_URL=http://homeassistant.local:8123
HA_TOKEN=            # a long-lived access token from your Home Assistant profile
ANTHROPIC_API_KEY=   # or LLM_PROVIDER=openai with OPENAI_API_KEY, or ollama with LLM_MODEL
```

[CLAUDE.md](CLAUDE.md#environment-variables) lists the rest.

## Run it from source

With `.env` in `src/home-mind-server/`, and `MEMORY_DB_PATH=./data/memory.db` in it:

```bash
cd src/home-mind-server
npm install
npm run dev            # http://localhost:3100
npm test
```

## Run it with Docker Compose

With `.env` in this folder:

```bash
docker compose up -d --build
curl http://localhost:3100/api/health
```

Memories are kept in the `conversation_data` volume. Conversations are gone after a restart unless you set `CONVERSATION_STORAGE=sqlite`, which keeps them there too.

### Coming from a version that ran Shodh Memory next to the server

Leave `SHODH_API_KEY` in your `.env` and the old `home-mind-shodh` container running, then start the new version as above. It copies your memories over once. When the log says `[memory] Moved … facts`, remove `SHODH_API_KEY` from `.env` and the old container with `docker compose up -d --remove-orphans`. The old `shodh_data` volume still holds the earlier copy until you delete it.

[CLAUDE.md](CLAUDE.md) describes how the server is built.
