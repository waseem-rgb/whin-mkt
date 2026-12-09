#!/usr/bin/env bash
# On the server: create (or reset) the platform admin's account, inside the running api container.
#   /opt/whin-mkt/current/deploy/scripts/create-admin.sh owner@example.com --name "Site owner"
#   /opt/whin-mkt/current/deploy/scripts/create-admin.sh owner@example.com --reset-password
#   /opt/whin-mkt/current/deploy/scripts/create-admin.sh owner@example.com --reset-authenticator
# The email must be in PLATFORM_ADMIN_EMAILS (/opt/whin-mkt/.env.prod). The password is typed twice,
# hidden, or taken from PLATFORM_ADMIN_PASSWORD in this shell (passed by name, never on a command line).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <email> [--name \"Name\"] [--reset-password] [--reset-authenticator]" >&2
  exit 64
fi

exec_args=(exec)
if [[ -n "${PLATFORM_ADMIN_PASSWORD:-}" ]]; then
  export PLATFORM_ADMIN_PASSWORD
  exec_args+=(-T -e PLATFORM_ADMIN_PASSWORD)
elif [[ ! -t 0 ]]; then
  echo "No terminal: set PLATFORM_ADMIN_PASSWORD for this one command instead." >&2
  exit 64
fi

exec "$here/dc.sh" "${exec_args[@]}" api node scripts/platform-create-admin.ts "$@"
