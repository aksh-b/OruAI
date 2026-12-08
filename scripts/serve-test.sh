#!/usr/bin/env bash
# A second oruai server for trying changes without touching the main one:
# port 8485, its own data (volume oruai-shake), the same Ollama and oruai.toml.
# Auth stays open while it has no keys. Stop it with: podman stop oruai-shake
set -euo pipefail
here="$(dirname "${BASH_SOURCE[0]}")"
podman rm -f oruai-shake >/dev/null 2>&1 || true
ORUAI_PODMAN_ARGS="-p 127.0.0.1:8485:8484 -v oruai-shake:/data -e ORUAI_DATA_DIR=/data --network oruai-net \
  -v /run/podman/podman.sock:/var/run/docker.sock \
  -e ORUAI_PROVIDERS__OLLAMA__BASE_URL=http://oruai-ollama:11434/v1 \
  -e ORUAI_MEDIA__IMAGE=mock/image -e ORUAI_MEDIA__SPEECH=mock/voice -e ORUAI_MEDIA__TRANSCRIPTION=mock/ears \
  --name oruai-shake" \
  "$here/in-container.sh" 'cargo build -q -p oruai-cli && /target/debug/oruai --log "warn,oruai_agent=info,oruai_server=info" serve --bind 0.0.0.0:8484 --local --ui web/dist'
