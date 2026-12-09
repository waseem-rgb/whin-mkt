#!/usr/bin/env bash
# On the server: docker compose for the live release, with the server's settings.
#   /opt/whin-mkt/current/deploy/scripts/dc.sh ps
#   /opt/whin-mkt/current/deploy/scripts/dc.sh logs -f --tail 200 api
set -euo pipefail
WHIN_ROOT="${WHIN_ROOT:-/opt/whin-mkt}"
exec docker compose \
  -f "$WHIN_ROOT/current/deploy/docker-compose.prod.yml" \
  --env-file "${WHIN_ENV_FILE:-$WHIN_ROOT/.env.prod}" \
  "$@"
