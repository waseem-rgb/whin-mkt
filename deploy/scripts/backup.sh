#!/usr/bin/env bash
# On the server: a compressed pg_dump of the WHIN-MKT database into /opt/whin-mkt/backups, keeping
# 7 days. Installed as a nightly cron job by server-setup.sh (/etc/cron.d/whin-mkt-backup).
# Restore: see docs/deploy/RUNBOOK.md ("Backup and restore").
set -euo pipefail
WHIN_ROOT="${WHIN_ROOT:-/opt/whin-mkt}"
BACKUP_DIR="${BACKUP_DIR:-$WHIN_ROOT/backups}"
KEEP_DAYS="${KEEP_DAYS:-7}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

umask 077
mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/whinmkt-$stamp.dump"
partial="$target.partial"

# Custom format (-Fc): compressed, restorable with pg_restore. User and database come from the
# postgres container's own environment, so no password passes through this script.
# shellcheck disable=SC2016  # expanded inside the container
"$here/dc.sh" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$partial"
mv "$partial" "$target"
echo "$(date -u +%FT%TZ) backup written: $target ($(du -h "$target" | cut -f1))"

find "$BACKUP_DIR" -maxdepth 1 -name 'whinmkt-*.dump' -type f -mtime +"$KEEP_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name '*.partial' -type f -mmin +120 -delete
