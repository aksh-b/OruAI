#!/usr/bin/env bash
# Run oruai-data's tests against throwaway Postgres and MySQL servers on the
# oruai-net network (removed again afterwards). SQLite, BigQuery and
# Snowflake (mocked) tests run without them.
#
#   scripts/data-test.sh
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
auth="${TMPDIR:-/tmp}/oruai-podman-auth"
mkdir -p "$auth" && echo '{}' > "$auth/config.json"
export DOCKER_CONFIG="$auth" REGISTRY_AUTH_FILE="$auth/config.json"
podman network exists oruai-net || podman network create oruai-net >/dev/null
podman rm -f oruai-data-pg oruai-data-my >/dev/null 2>&1 || true
podman run -d --rm --name oruai-data-pg --network oruai-net -e POSTGRES_PASSWORD=oruai \
  docker.io/library/postgres:17-alpine >/dev/null
podman run -d --rm --name oruai-data-my --network oruai-net -e MYSQL_ROOT_PASSWORD=oruai -e MYSQL_DATABASE=app \
  docker.io/library/mysql:8.4 >/dev/null
trap 'podman rm -f oruai-data-pg oruai-data-my >/dev/null 2>&1 || true' EXIT
until podman exec oruai-data-pg pg_isready -q; do sleep 1; done
until podman exec oruai-data-my mysqladmin ping -h 127.0.0.1 -poruai --silent >/dev/null 2>&1; do sleep 2; done
ORUAI_PODMAN_ARGS="--network oruai-net -e ORUAI_TEST_PG=postgres://postgres@oruai-data-pg:5432/postgres -e ORUAI_TEST_MYSQL=mysql://root@oruai-data-my:3306/app -e ORUAI_TEST_DB_PASSWORD=oruai ${ORUAI_PODMAN_ARGS:-}" \
  "$here/in-container.sh" "cargo test -p oruai-data ${*:-}"
