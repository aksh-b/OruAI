#!/usr/bin/env bash
# Build and serve oruai (API + dashboard) from the dev container on
# http://localhost:8484. Data lives in the oruai-data volume. The port is
# published on 127.0.0.1 only, hence --local: auth stays open until the
# first API key is created.
#
#   scripts/serve.sh                 # builds web/ first if needed
#   ANTHROPIC_API_KEY=... scripts/serve.sh
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ ! -f "$here/../web/dist/index.html" ]; then
  (cd "$here/../web" && npm install && npm run build)
fi
default_model="${ORUAI_DEFAULT_MODEL:-}"
# Without a key or a default_model in oruai.toml, fall back to the mock model.
if [ -z "$default_model" ] && [ -z "${ANTHROPIC_API_KEY:-}" ] \
  && ! grep -q '^default_model' "$here/../oruai.toml" 2>/dev/null; then
  default_model="mock/echo"
fi
# Ollama: a base_url under [providers.ollama] in oruai.toml wins. Otherwise
# prefer the one scripts/ollama.sh runs next to oruai (reached over the
# oruai-net network, no Windows changes needed), then model servers on
# Windows (Ollama, LM Studio) at the podman VM's gateway; those must listen
# beyond 127.0.0.1 and be allowed through the Windows firewall.
host_ip="$(podman machine ssh "ip route" 2>/dev/null | awk '/^default/ {print $3; exit}' | tr -d '\r')"
extra=""
ollama_url=""
if [ "$(podman inspect -f '{{.State.Running}}' oruai-ollama 2>/dev/null)" = "true" ]; then
  extra="--network oruai-net"
  ollama_url="http://oruai-ollama:11434/v1"
elif [ -n "$host_ip" ]; then
  ollama_url="http://$host_ip:11434/v1"
fi
if awk '/^\[/ { s = ($0 == "[providers.ollama]") } s && /^base_url/ { found = 1 } END { exit !found }' \
  "$here/../oruai.toml" 2>/dev/null; then
  ollama_url=""
fi
ollama_url="${ORUAI_PROVIDERS__OLLAMA__BASE_URL:-$ollama_url}"
if [ -n "$ollama_url" ]; then
  extra="$extra -e ORUAI_PROVIDERS__OLLAMA__BASE_URL=$ollama_url"
fi
if [ -n "$host_ip" ]; then
  extra="$extra -e ORUAI_PROVIDERS__LMSTUDIO__BASE_URL=${ORUAI_PROVIDERS__LMSTUDIO__BASE_URL:-http://$host_ip:1234/v1}"
fi
# Without real media models configured, use the mock ones so the media
# tools, the playground mic and the /v1/audio and /v1/images endpoints work.
if ! grep -q '^\[media\]' "$here/../oruai.toml" 2>/dev/null; then
  extra="$extra -e ORUAI_MEDIA__IMAGE=${ORUAI_MEDIA__IMAGE:-mock/image} -e ORUAI_MEDIA__SPEECH=${ORUAI_MEDIA__SPEECH:-mock/voice} -e ORUAI_MEDIA__TRANSCRIPTION=${ORUAI_MEDIA__TRANSCRIPTION:-mock/ears}"
fi
# The code sandbox starts sibling containers through the podman socket.
if podman machine ssh "test -S /run/podman/podman.sock" 2>/dev/null; then
  extra="$extra -v /run/podman/podman.sock:/var/run/docker.sock"
fi
ORUAI_PODMAN_ARGS="-p 127.0.0.1:8484:8484 -v oruai-data:/data -e ORUAI_DATA_DIR=/data ${default_model:+-e ORUAI_DEFAULT_MODEL=$default_model} $extra" \
  "$here/in-container.sh" 'cargo build -q -p oruai-cli && /target/debug/oruai --log "warn,oruai_tools=info,oruai_agent=info,oruai_server=info" serve --bind 0.0.0.0:8484 --local --ui web/dist'
