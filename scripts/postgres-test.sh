#!/usr/bin/env bash
# Run the store tests against a throwaway Postgres: starts postgres:17 as
# oruai-pg on the oruai-net network, runs oruai-store's tests with the postgres
# feature, and removes the container again.
#
#   scripts/postgres-test.sh
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
auth="${TMPDIR:-/tmp}/oruai-podman-auth"
mkdir -p "$auth" && echo '{}' > "$auth/config.json"
export DOCKER_CONFIG="$auth" REGISTRY_AUTH_FILE="$auth/config.json"
podman network exists oruai-net || podman network create oruai-net >/dev/null
podman rm -f oruai-pg >/dev/null 2>&1 || true
podman run -d --rm --name oruai-pg --network oruai-net -e POSTGRES_PASSWORD=oruai \
  docker.io/library/postgres:17-alpine >/dev/null
trap 'podman rm -f oruai-pg >/dev/null 2>&1 || true' EXIT
until podman exec oruai-pg pg_isready -q; do sleep 1; done
ORUAI_PODMAN_ARGS="--network oruai-net -e ORUAI_TEST_POSTGRES_URL=postgres://postgres:oruai@oruai-pg:5432/postgres ${ORUAI_PODMAN_ARGS:-}" \
  "$here/in-container.sh" "cargo test -p oruai-store --features postgres ${*:-}"
