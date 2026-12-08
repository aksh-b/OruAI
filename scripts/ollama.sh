#!/usr/bin/env bash
# Run Ollama inside the podman machine, next to the oruai server, and pull
# models into it. oruai reaches it over the oruai-net network, so nothing on
# Windows (Ollama settings, firewall) is involved. CPU only. Models get a
# 12k-token context (OLLAMA_CONTEXT_LENGTH): Ollama's own default is small
# and it cuts longer prompts off silently. To change it, remove the
# container (podman rm -f oruai-ollama; the models are kept) and run again.
#
#   scripts/ollama.sh                    # start, and pull gemma3:1b
#   scripts/ollama.sh qwen3:4b llama3.2  # start, and pull these models
#   scripts/ollama.sh stop
set -euo pipefail
auth="${TMPDIR:-/tmp}/oruai-podman-auth"
mkdir -p "$auth" && echo '{}' > "$auth/config.json"
export DOCKER_CONFIG="$auth" REGISTRY_AUTH_FILE="$auth/config.json" MSYS_NO_PATHCONV=1

if [ "${1:-}" = "stop" ]; then
  podman stop oruai-ollama >/dev/null && echo "stopped oruai-ollama"
  exit 0
fi

podman network exists oruai-net || podman network create oruai-net >/dev/null
if ! podman container exists oruai-ollama; then
  podman run -d --name oruai-ollama --network oruai-net \
    -v oruai-ollama:/root/.ollama \
    -e OLLAMA_KEEP_ALIVE=30m \
    -e OLLAMA_CONTEXT_LENGTH="${OLLAMA_CONTEXT_LENGTH:-12288}" \
    docker.io/ollama/ollama:latest >/dev/null
elif [ "$(podman inspect -f '{{.State.Running}}' oruai-ollama)" != "true" ]; then
  podman start oruai-ollama >/dev/null
fi
for i in $(seq 1 30); do podman exec oruai-ollama ollama list >/dev/null 2>&1 && break; sleep 1; done

models=("$@")
[ ${#models[@]} -eq 0 ] && models=(gemma3:1b)
for m in "${models[@]}"; do
  podman exec oruai-ollama ollama pull "$m"
done
podman exec oruai-ollama ollama list
echo "oruai-ollama is running; restart scripts/serve.sh to use it."
