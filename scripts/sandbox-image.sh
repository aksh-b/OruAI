#!/usr/bin/env bash
# Builds localhost/oruai-sandbox-python (see sandbox.Containerfile).
set -euo pipefail
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && (pwd -W 2>/dev/null || pwd))"
auth="${TMPDIR:-/tmp}/oruai-podman-auth"
mkdir -p "$auth" && echo '{}' > "$auth/config.json"
MSYS_NO_PATHCONV=1 DOCKER_CONFIG="$auth" REGISTRY_AUTH_FILE="$auth/config.json" \
  podman build -t localhost/oruai-sandbox-python:latest -f "$dir/sandbox.Containerfile" "$dir"
