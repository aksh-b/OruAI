#!/usr/bin/env bash
# Run the oruai CLI against the same data as scripts/serve.sh (the oruai-data
# volume), e.g.:
#
#   scripts/oruai.sh keys create --name me --scope admin
#   scripts/oruai.sh runs list
set -euo pipefail
here="$(dirname "${BASH_SOURCE[0]}")"
args=""
for a in "$@"; do args+=" $(printf '%q' "$a")"; done
ORUAI_PODMAN_ARGS="-v oruai-data:/data -e ORUAI_DATA_DIR=/data" \
  "$here/in-container.sh" "cargo build -q -p oruai-cli && /target/debug/oruai$args"
