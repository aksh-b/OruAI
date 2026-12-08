#!/usr/bin/env bash
# Run the vector index tests against throwaway Qdrant and pgvector
# containers on the oruai-net network, removing them afterwards.
#
#   scripts/vector-test.sh
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
auth="${TMPDIR:-/tmp}/oruai-podman-auth"
mkdir -p "$auth" && echo '{}' > "$auth/config.json"
export DOCKER_CONFIG="$auth" REGISTRY_AUTH_FILE="$auth/config.json"
podman network exists oruai-net || podman network create oruai-net >/dev/null
podman rm -f oruai-qdrant oruai-pgvector >/dev/null 2>&1 || true
podman run -d --rm --name oruai-qdrant --network oruai-net docker.io/qdrant/qdrant:v1.15.4 >/dev/null
podman run -d --rm --name oruai-pgvector --network oruai-net -e POSTGRES_PASSWORD=oruai \
  docker.io/pgvector/pgvector:pg17 >/dev/null
trap 'podman rm -f oruai-qdrant oruai-pgvector >/dev/null 2>&1 || true' EXIT
until podman exec oruai-pgvector pg_isready -q; do sleep 1; done
ORUAI_PODMAN_ARGS="--network oruai-net -e ORUAI_TEST_QDRANT_URL=http://oruai-qdrant:6333 -e ORUAI_TEST_PGVECTOR_URL=postgres://postgres:oruai@oruai-pgvector:5432/postgres ${ORUAI_PODMAN_ARGS:-}" \
  "$here/in-container.sh" "cargo test -p oruai-memory --test vector_index ${*:-}"
