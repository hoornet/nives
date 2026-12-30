#!/usr/bin/env bash
# Maps /data/options.json (HA add-on config) to environment variables
# that home-mind-server's loadConfig() expects.
# Writes to /var/run/s6/container_environment/ so all s6 services inherit them.

set -eo pipefail

S6_ENV_DIR="/var/run/s6/container_environment"
OPTIONS="/data/options.json"

write_env() {
    local name="$1"
    local value="$2"
    if [ -n "$value" ]; then
        printf '%s' "$value" > "${S6_ENV_DIR}/${name}"
    fi
}

# Generate the add-on's own API token on first run.
#
# Without this the server's auth middleware stays dormant and port 3100 is wide
# open to anything that can reach the container: /api/chat can drive Home
# Assistant, and DELETE /api/memory/:userId wipes everything the user has taught
# it. The token is persisted in /data so it survives restarts and updates — the
# companion integration receives it via the Supervisor discovery message, so
# there is nothing for the user to copy or configure.
if [ ! -f /data/.api_token ]; then
    openssl rand -hex 32 > /data/.api_token
    echo "[init] Generated a new API token for the Nives server"
fi
chmod 600 /data/.api_token 2>/dev/null || true

API_TOKEN=$(cat /data/.api_token)

# Read options. The "cloud" group holds voice and transcription; it keeps that
# name because the Supervisor would drop the settings under a new one.
# Keys, model and URL are typed or pasted into the configuration form, where a
# stray space is easy to miss and makes every request fail; trim them.
TRIM='| sub("^\\s+"; "") | sub("\\s+$"; "")'
VOICE_KEY_OPTION=$(jq -r "(.cloud.voice_key // \"\") $TRIM" "$OPTIONS")
TRANSCRIPTION=$(jq -r '.cloud.transcription // false' "$OPTIONS")
VOICE_CHOICE=$(jq -r '.cloud.voice // "off"' "$OPTIONS")
LLM_PROVIDER=$(jq -r "(.byok.provider // \"openrouter\") $TRIM" "$OPTIONS")
LLM_API_KEY=$(jq -r "(.byok.api_key // \"\") $TRIM" "$OPTIONS")
LLM_MODEL=$(jq -r "(.byok.model // \"\") $TRIM" "$OPTIONS")
LLM_BASE_URL=$(jq -r "(.byok.base_url // \"\") $TRIM" "$OPTIONS")
CUSTOM_PROMPT=$(jq -r '.custom_prompt // ""' "$OPTIONS")
MAX_OUTPUT_TOKENS=$(jq -r '.max_output_tokens // ""' "$OPTIONS")
REASONING_EFFORT=$(jq -r '.reasoning_effort // ""' "$OPTIONS")
# `// ""` would turn an explicit false into "", so test for null instead.
LAYOUT_FROM_EXPOSED=$(jq -r 'if .layout_from_exposed == null then "" else (.layout_from_exposed|tostring) end' "$OPTIONS")
TOOLS_FROM_EXPOSED=$(jq -r 'if .tools_from_exposed == null then "" else (.tools_from_exposed|tostring) end' "$OPTIONS")
LAYOUT_DOMAINS=$(jq -r '.layout_domains // ""' "$OPTIONS")
LOG_LEVEL=$(jq -r '.log_level // "info"' "$OPTIONS")

# --- LLM configuration ---
# The user provides their own API key
write_env "LLM_PROVIDER" "$LLM_PROVIDER"

case "$LLM_PROVIDER" in
    anthropic)
        write_env "ANTHROPIC_API_KEY" "$LLM_API_KEY"
        ;;
    openai)
        write_env "OPENAI_API_KEY" "$LLM_API_KEY"
        [ -n "$LLM_BASE_URL" ] && write_env "OPENAI_BASE_URL" "$LLM_BASE_URL"
        ;;
    openrouter)
        # OpenRouter is OpenAI-compatible — rewrite provider to openai
        write_env "LLM_PROVIDER" "openai"
        write_env "OPENAI_API_KEY" "$LLM_API_KEY"
        write_env "OPENAI_BASE_URL" "https://openrouter.ai/api/v1"
        ;;
    mistral)
        # Mistral's API is OpenAI-compatible — rewrite provider to openai, like
        # OpenRouter. The base URL may be overridden for another Mistral
        # endpoint. Name it in the log when it is: one left over from a previous
        # provider (Ollama needs one) would otherwise take the requests unnoticed.
        write_env "LLM_PROVIDER" "openai"
        write_env "OPENAI_API_KEY" "$LLM_API_KEY"
        write_env "OPENAI_BASE_URL" "${LLM_BASE_URL:-https://api.mistral.ai/v1}"
        if [ -n "$LLM_BASE_URL" ]; then
            # A user:password@ part or a query string can carry a credential,
            # and this log gets pasted into bug reports.
            shown=$(printf '%s' "${LLM_BASE_URL%%\?*}" | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/@]*@#\1#')
            echo "[init] Mistral: using the API Base URL from the configuration (${shown})"
        fi
        ;;
    ollama)
        write_env "OLLAMA_BASE_URL" "${LLM_BASE_URL:-http://homeassistant:11434/v1}"
        ;;
esac

# Model, with a per-provider default when the user leaves it blank.
# Only OpenRouter used to get a default; every other provider fell through to
# the server's own built-in default, which is an Anthropic model id. Pointing
# that at OpenAI or Ollama gets a "model not found" error that reads like the
# add-on is broken rather than like a missing setting.
# Anthropic's API names a model claude-haiku-5-5; OpenRouter names the same
# model anthropic/claude-haiku-5.5, and that is the example people copy.
# Sent to Anthropic it fails every request with "model not found", so turn
# an OpenRouter-style Anthropic id into Anthropic's own and say so.
if [ "$LLM_PROVIDER" = "anthropic" ] && [ "${LLM_MODEL#anthropic/}" != "$LLM_MODEL" ]; then
    converted=$(printf '%s' "${LLM_MODEL#anthropic/}" | tr '.' '-')
    echo "[init] Model '${LLM_MODEL}' is how OpenRouter names it; with an Anthropic key using '${converted}'"
    LLM_MODEL="$converted"
fi

if [ -n "$LLM_MODEL" ]; then
    write_env "LLM_MODEL" "$LLM_MODEL"
else
    case "$LLM_PROVIDER" in
        openrouter)
            write_env "LLM_MODEL" "anthropic/claude-haiku-5.5"
            echo "[init] No model set — defaulting to anthropic/claude-haiku-5.5"
            ;;
        openai)
            # gpt-5-mini, the default up to 2.15.1, ended on 2026-12-11. OpenAI
            # names gpt-6.1-terra as its successor, but its page says that tools
            # need the Responses API, which Nives does not speak. gpt-6-luna
            # takes them on Chat Completions with thinking off, so say that
            # unless the user chose a value. The server would find out by itself,
            # at the cost of one refused request. With a Base URL it is left to
            # find out: that may be a local server whose model does think.
            write_env "LLM_MODEL" "gpt-6-luna"
            if [ -z "$LLM_BASE_URL" ]; then
                REASONING_EFFORT="${REASONING_EFFORT:-none}"
            fi
            echo "[init] No model set — defaulting to gpt-6-luna"
            ;;
        mistral)
            write_env "LLM_MODEL" "mistral-small-latest"
            echo "[init] No model set — defaulting to mistral-small-latest"
            ;;
        ollama)
            echo "[init] WARNING: Ollama has no default model. Set 'Model' in the add-on"
            echo "[init]          configuration to the name you pulled (e.g. qwen3:8b),"
            echo "[init]          otherwise chat will fail with a model-not-found error."
            ;;
        anthropic)
            write_env "LLM_MODEL" "claude-haiku-5-5"
            echo "[init] No model set — defaulting to claude-haiku-5-5"
            ;;
    esac
fi

# No key for a provider that needs one. The server would fail its config
# check and s6 would restart it every few seconds, with nothing shown in
# Home Assistant. NIVES_NEEDS_KEY tells the nives-server service to post a
# notification and wait instead. Ollama runs without a key.
if [ -z "$LLM_API_KEY" ]; then
    case "$LLM_PROVIDER" in
        anthropic|openai|openrouter|mistral)
            write_env "NIVES_NEEDS_KEY" "$LLM_PROVIDER"
            echo "[init] No API key is set for Provider '${LLM_PROVIDER}', so the Nives server will not start."
            echo "[init]   Add one under API Key in the add-on's Configuration, save, and restart the add-on."
            ;;
    esac
fi

# --- Optional voice and transcription (opt-in, default off) ---
# Both run on OpenRouter's speech endpoints, so they need an OpenRouter key: the
# Voice Key when one is set, else the chat key when Provider is openrouter. The
# Voice Key lets any provider answer (Anthropic, Mistral, a local Ollama) while
# Nives still speaks and listens.
#
# A Voice Key that is not an OpenRouter key (they start with "sk-or-") is not
# used: it would fail anyway, and sending it would hand another provider's key
# to OpenRouter. The easy mistake is pasting the Anthropic key twice.
VOICE_KEY=""
VOICE_KEY_SOURCE=""
if [ -n "$VOICE_KEY_OPTION" ] && [ "${VOICE_KEY_OPTION#sk-or-}" = "$VOICE_KEY_OPTION" ]; then
    echo "[init] Voice Key is not an OpenRouter key (those start with sk-or-), so it is not used. Paste an OpenRouter key there for voice and transcription."
    VOICE_KEY_OPTION=""
fi
if [ -n "$VOICE_KEY_OPTION" ]; then
    VOICE_KEY="$VOICE_KEY_OPTION"
    VOICE_KEY_SOURCE="Voice Key"
elif [ "$LLM_PROVIDER" = "openrouter" ] && [ -n "$LLM_API_KEY" ]; then
    VOICE_KEY="$LLM_API_KEY"
    VOICE_KEY_SOURCE="API Key"
fi
if [ -z "$VOICE_KEY" ] && { [ "$TRANSCRIPTION" = "true" ] || [ "$VOICE_CHOICE" != "off" ]; }; then
    echo "[init] Voice and transcription need an OpenRouter key: set Voice Key, or Provider openrouter with its API Key. Leaving them off."
fi

# Listening is billed to the key like chat, so it stays off until the user asks
# for it. When off we write nothing: the server's default STT_PROVIDER is "none"
# and /api/stt answers 501, which is what tells the integration not to offer a
# speech-to-text entity at all. For Slovene, MAI-Transcribe 2 heard
# far better than Whisper (2026-09).
if [ "$TRANSCRIPTION" = "true" ] && [ -n "$VOICE_KEY" ]; then
    write_env "STT_PROVIDER" "openai"
    write_env "STT_API_KEY" "$VOICE_KEY"
    write_env "STT_BASE_URL" "https://openrouter.ai/api/v1"
    write_env "STT_MODEL" "microsoft/mai-transcribe-2"
    echo "[init] transcription: on (microsoft/mai-transcribe-2, paid from the ${VOICE_KEY_SOURCE})"
fi

# Speaking is billed to the key too, so it stays off until the user picks a
# voice. When off we write nothing: the server's default TTS_PROVIDER is "none"
# and /api/tts answers 501, which is what tells the integration not to offer a
# text-to-speech entity at all.
#
# A voice is language-specific, so each choice carries its language with it.
# The integration advertises exactly that language rather than offering itself
# for every pipeline, and the language also has to reach the model: Slovene
# inflects the first person for the speaker's gender, so a female voice saying
# "Ugasnil sem" is wrong in a way no listener will forgive.
if [ "$VOICE_CHOICE" != "off" ] && [ -n "$VOICE_KEY" ]; then
    # Gender travels with the voice on purpose: the voice decides, not the
    # persona, because the user hears the voice. The model travels with it too,
    # since a voice name only means something to its own model. Petra and Rok
    # moved from microsoft/mai-voice-2 (expires 2026-12-31) to mai-voice-2.1 in
    # 2.10.0: same Azure voices, Rok's test clip came back byte for byte the
    # same. The "premium" voice is Talia on ElevenLabs v4 since 2.15.1, given by
    # its voice ID: the voices OpenRouter knows by name are ElevenLabs' Default
    # voices, which it retires after 2026-12-31, and jessica, used until then,
    # is one of them. Talia was picked by ear from the replacements ElevenLabs
    # lists, because it stresses the words right. There is no male premium voice
    # yet. It costs three to four times as much as the standard voices ($80
    # against $22 per million characters in 2026-12). The server decides per
    # model whether numbers and initialisms are spelled out for the voice, and
    # what else the voice needs to be told.
    case "$VOICE_CHOICE" in
        slovene_female)         TTS_MODEL_ID="microsoft/mai-voice-2.1"; TTS_VOICE_ID="sl-SI-PetraNeural"; TTS_LANG="sl"; TTS_GENDER="female" ;;
        slovene_male)           TTS_MODEL_ID="microsoft/mai-voice-2.1"; TTS_VOICE_ID="sl-SI-RokNeural";   TTS_LANG="sl"; TTS_GENDER="male" ;;
        slovene_female_premium) TTS_MODEL_ID="elevenlabs/eleven-v4";    TTS_VOICE_ID="OZ0L6eISlOejga3XjDFt"; TTS_LANG="sl"; TTS_GENDER="female" ;;
        *)                      TTS_MODEL_ID=""; TTS_VOICE_ID=""; TTS_LANG=""; TTS_GENDER="" ;;
    esac
    if [ -n "$TTS_VOICE_ID" ]; then
        write_env "TTS_PROVIDER" "openai"
        write_env "TTS_API_KEY" "$VOICE_KEY"
        write_env "TTS_BASE_URL" "https://openrouter.ai/api/v1"
        write_env "TTS_MODEL" "$TTS_MODEL_ID"
        write_env "TTS_VOICE" "$TTS_VOICE_ID"
        write_env "TTS_LANGUAGE" "$TTS_LANG"
        write_env "TTS_VOICE_GENDER" "$TTS_GENDER"
        echo "[init] voice: on (${VOICE_CHOICE}, ${TTS_GENDER}, ${TTS_MODEL_ID}, paid from the ${VOICE_KEY_SOURCE})"
    else
        echo "[init] voice: unknown choice '${VOICE_CHOICE}', staying silent"
    fi
fi

# --- Home Assistant (automatic via Supervisor) ---
# SUPERVISOR_TOKEN may be in the s6 container environment or shell env
SUPERVISOR_TOKEN="${SUPERVISOR_TOKEN:-}"
if [ -z "$SUPERVISOR_TOKEN" ] && [ -f "${S6_ENV_DIR}/SUPERVISOR_TOKEN" ]; then
    SUPERVISOR_TOKEN=$(cat "${S6_ENV_DIR}/SUPERVISOR_TOKEN")
fi
if [ -z "$SUPERVISOR_TOKEN" ]; then
    echo "[init] WARNING: SUPERVISOR_TOKEN is empty — HA API calls will fail (401)"
    echo "[init] DEBUG: s6 env dir contents: $(ls ${S6_ENV_DIR}/ 2>/dev/null | tr '\n' ' ')"
    echo "[init] DEBUG: env vars with SUPER: $(env | grep -i SUPER 2>/dev/null || echo 'none')"
else
    echo "[init] SUPERVISOR_TOKEN found (${#SUPERVISOR_TOKEN} chars)"
fi
write_env "HA_URL" "http://supervisor/core"
write_env "HA_TOKEN" "$SUPERVISOR_TOKEN"

# --- Memory ---
write_env "MEMORY_DB_PATH" "/data/memory.db"
# Where versions up to 2.12 kept the memories. The server copies them to the
# file above once, and deletes this folder 30 days later.
write_env "SHODH_STORAGE" "/data/shodh"
# The key of that earlier memory's own server, which no longer runs.
rm -f /data/.shodh_key

# --- Memory page ---
# The page Home Assistant shows in its sidebar, through ingress (config.yaml).
write_env "PAGE_PORT" "8099"
# A new ingress page starts hidden from the sidebar. Show it once, so everyone in
# the house finds it; whoever turns it off afterwards keeps it off.
PANEL_SHOWN="/data/.page_panel_shown"
if [ ! -f "$PANEL_SHOWN" ] && [ -n "$SUPERVISOR_TOKEN" ]; then
    if curl -sf -o /dev/null --max-time 10 -X POST \
        -H "Authorization: Bearer ${SUPERVISOR_TOKEN}" \
        -H "Content-Type: application/json" \
        -d '{"ingress_panel":true}' \
        http://supervisor/addons/self/options; then
        touch "$PANEL_SHOWN"
        echo "[init] Memory page added to the sidebar"
    else
        echo "[init] Could not add the memory page to the sidebar; turn on Show in sidebar on the add-on's page"
    fi
fi

# --- API auth ---
#
# Hand the token to the companion integration through a file in /config. The
# add-on has config:rw, so this lands in the directory Home Assistant reads its
# own configuration from, and the integration re-reads it every time it sets up.
# That is what makes it work for installs that already exist.
#
# 2.4.0 tried to do this through the Supervisor discovery message instead, and
# broke Assist for every existing user: Supervisor DEDUPLICATES discovery, so
# re-announcing returns the same uuid, raises no new event, and the config flow
# never re-runs — the entry never learned the token while the server had already
# started rejecting it. A file has no such one-shot semantics.
#
# Requiring the token is gated on PROOF that the integration can read it, not on
# the assumption that it can. The integration writes back the SHA-256 of the
# token it loaded; we only switch enforcement on once that receipt matches.
#
# So the first start after an update always leaves auth off: we hand the token
# over, Home Assistant restarts into the new integration, and it leaves the
# receipt. The next start of this add-on sees the receipt and starts requiring
# the token. One extra restart in exchange for it being impossible to lock the
# integration out — which is exactly what 2.4.0 did.
#
# Rotating the token invalidates the receipt, so auth falls back to off (not to
# broken) until the integration confirms the new one.
TOKEN_HANDOFF="/config/nives/.api_token"
TOKEN_ACK="${TOKEN_HANDOFF}.ack"

if mkdir -p "$(dirname "$TOKEN_HANDOFF")" 2>/dev/null &&
    printf '%s' "$API_TOKEN" > "$TOKEN_HANDOFF" 2>/dev/null; then
    chmod 600 "$TOKEN_HANDOFF" 2>/dev/null || true

    EXPECTED_ACK=$(printf '%s' "$API_TOKEN" | openssl dgst -sha256 -r 2>/dev/null | cut -d' ' -f1)
    ACTUAL_ACK=$(tr -d '[:space:]' < "$TOKEN_ACK" 2>/dev/null || echo "")

    if [ -n "$EXPECTED_ACK" ] && [ "$ACTUAL_ACK" = "$EXPECTED_ACK" ]; then
        write_env "API_TOKEN" "$API_TOKEN"
        echo "[init] API authentication enabled"
    else
        echo "[init] API authentication not enabled yet — waiting for the Nives"
        echo "[init]          integration to confirm it has the access token."
        echo "[init]          This is normal right after an update; it takes effect"
        echo "[init]          the next time the add-on starts."
    fi
else
    echo "[init] WARNING: could not write ${TOKEN_HANDOFF}."
    echo "[init]          Leaving the Nives API unauthenticated so the integration"
    echo "[init]          keeps working. Port 3100 is reachable by anything on the"
    echo "[init]          same network."
fi

# --- Server configuration (always the same in add-on mode) ---
write_env "PORT" "3100"
write_env "CONVERSATION_STORAGE" "sqlite"
write_env "CONVERSATION_DB_PATH" "/data/conversations.db"
write_env "MEMORY_CLEANUP_INTERVAL_HOURS" "6"
write_env "LOG_LEVEL" "$LOG_LEVEL"

# --- Optional ---
[ -n "$CUSTOM_PROMPT" ] && write_env "CUSTOM_PROMPT" "$CUSTOM_PROMPT"
[ -n "$MAX_OUTPUT_TOKENS" ] && write_env "MAX_OUTPUT_TOKENS" "$MAX_OUTPUT_TOKENS"
[ -n "$REASONING_EFFORT" ] && write_env "REASONING_EFFORT" "$REASONING_EFFORT"
[ -n "$LAYOUT_FROM_EXPOSED" ] && write_env "LAYOUT_FROM_EXPOSED" "$LAYOUT_FROM_EXPOSED"
[ -n "$TOOLS_FROM_EXPOSED" ] && write_env "TOOLS_FROM_EXPOSED" "$TOOLS_FROM_EXPOSED"
[ -n "$LAYOUT_DOMAINS" ] && write_env "LAYOUT_DOMAINS" "$LAYOUT_DOMAINS"

echo "[init] Environment configured (provider=${LLM_PROVIDER}, max_output_tokens=${MAX_OUTPUT_TOKENS:-default}, reasoning_effort=${REASONING_EFFORT:-default})"
