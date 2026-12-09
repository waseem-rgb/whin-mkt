#!/usr/bin/env bash
# From the Mac: deploy the committed HEAD of this repository to the WHIN-MKT test server.
#   deploy/scripts/deploy.sh              package HEAD, copy it over, build, migrate, start, wait for health
#   deploy/scripts/deploy.sh --upload     only copy and unpack HEAD (first time: then run make-env.sh there)
#   deploy/scripts/deploy.sh --rollback   make the previous release live again
#   deploy/scripts/deploy.sh --status     show the containers and the API health
# Only what is committed goes: `git archive HEAD` (never uncommitted files, never .env).
# Overridable: WHIN_SSH_HOST (root@64.227.178.131), WHIN_SSH_KEY (~/.ssh/whin_mkt_droplet),
# WHIN_ROOT (/opt/whin-mkt).
set -euo pipefail

SSH_HOST="${WHIN_SSH_HOST:-root@64.227.178.131}"
SSH_KEY="${WHIN_SSH_KEY:-$HOME/.ssh/whin_mkt_droplet}"
WHIN_ROOT="${WHIN_ROOT:-/opt/whin-mkt}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o ServerAliveInterval=30)

die() { echo "deploy: $*" >&2; exit 1; }
# shellcheck disable=SC2029  # the remote commands are built here on purpose (fixed paths, no secrets)
remote() { ssh "${SSH_OPTS[@]}" "$SSH_HOST" "$@"; }

mode="deploy"
case "${1:-}" in
  '') ;;
  --upload) mode="upload";;
  --rollback) mode="rollback";;
  --status) mode="status";;
  -h|--help) sed -n '2,11p' "$0"; exit 0;;
  *) die "unknown option $1 (--upload, --rollback, --status)";;
esac

if [[ "$mode" == rollback || "$mode" == status ]]; then
  remote "bash '$WHIN_ROOT/current/deploy/scripts/release.sh' ${mode}"
  exit 0
fi

repo="$(git rev-parse --show-toplevel)"
cd "$repo"
sha="$(git rev-parse --short=12 HEAD)"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Note: uncommitted changes are NOT deployed; deploying commit $sha as committed."
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT
archive="$tmpdir/whin-mkt-$sha.tar.gz"
git archive --format=tar.gz -o "$archive" HEAD
echo "Packaged $sha ($(du -h "$archive" | cut -f1))."

remote "install -d -m 0755 '$WHIN_ROOT/releases'"
scp "${SSH_OPTS[@]}" -q "$archive" "$SSH_HOST:$WHIN_ROOT/releases/$sha.tar.gz"
remote "set -e; d='$WHIN_ROOT/releases/$sha'; rm -rf \"\$d.tmp\"; mkdir -p \"\$d.tmp\"; tar -xzf \"\$d.tar.gz\" -C \"\$d.tmp\"; rm -rf \"\$d\"; mv \"\$d.tmp\" \"\$d\"; rm -f \"\$d.tar.gz\"; echo \"$sha\" > \"\$d/RELEASE\""
echo "Unpacked into $WHIN_ROOT/releases/$sha."

if [[ "$mode" == upload ]]; then
  echo "Uploaded only. Next on the server: bash $WHIN_ROOT/releases/$sha/deploy/scripts/make-env.sh"
  exit 0
fi

# -t: a terminal for progress output; release.sh never asks questions.
ssh -t "${SSH_OPTS[@]}" "$SSH_HOST" "bash '$WHIN_ROOT/releases/$sha/deploy/scripts/release.sh' activate '$sha'"
