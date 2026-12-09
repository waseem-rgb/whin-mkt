#!/usr/bin/env bash
# On the server (called by deploy.sh over ssh; may also be run by hand as root):
#   release.sh activate <sha>   build the images of /opt/whin-mkt/releases/<sha>, run the migrations,
#                               make it the live release (current), start, wait for health
#   release.sh rollback         make the previous release live again (images kept; migrations stay)
#   release.sh status           containers and health
set -euo pipefail

WHIN_ROOT="${WHIN_ROOT:-/opt/whin-mkt}"
ENV_FILE="${WHIN_ENV_FILE:-$WHIN_ROOT/.env.prod}"
KEEP="${WHIN_KEEP_RELEASES:-3}"
WAIT_TIMEOUT="${WHIN_WAIT_TIMEOUT:-300}"
RELEASES="$WHIN_ROOT/releases"

die() { echo "release: $*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

# docker compose for one release folder ($1), with the server's settings.
dc_for() {
  local dir="$1"; shift
  docker compose -f "$dir/deploy/docker-compose.prod.yml" --env-file "$ENV_FILE" "$@"
}

link_target() { [[ -L "$1" ]] && basename "$(readlink "$1")" || true; }

status() {
  local dir="$WHIN_ROOT/current"
  [[ -L "$dir" ]] || die "no live release yet."
  echo "Live release: $(link_target "$WHIN_ROOT/current")   previous: $(link_target "$WHIN_ROOT/previous")"
  dc_for "$dir" ps --format 'table {{.Service}}\t{{.Status}}'
  echo
  echo -n "API health: "
  dc_for "$dir" exec -T api node -e "fetch('http://127.0.0.1:4200/health').then(async r=>{console.log(r.status, await r.text());process.exit(r.ok?0:1)},e=>{console.log(e.message);process.exit(1)})"
}

go_live() {
  local sha="$1"
  docker tag "whin-mkt-api:$sha" whin-mkt-api:current
  docker tag "whin-mkt-web:$sha" whin-mkt-web:current
  ln -sfn "releases/$sha" "$WHIN_ROOT/current.new"
  mv -T "$WHIN_ROOT/current.new" "$WHIN_ROOT/current"
  touch "$RELEASES/$sha"
  step "Starting release $sha"
  if ! dc_for "$WHIN_ROOT/current" up -d --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT"; then
    dc_for "$WHIN_ROOT/current" ps
    dc_for "$WHIN_ROOT/current" logs --tail 60 api web caddy || true
    die "release $sha did not become healthy (see the logs above). To go back: deploy.sh --rollback"
  fi
  # Caddy's bind mounts (Caddyfile, guide) resolve the `current` symlink when the
  # container starts, so restart it on every release to pick up the new files.
  dc_for "$WHIN_ROOT/current" up -d --force-recreate --no-deps caddy
}

prune() {
  step "Keeping the last $KEEP releases"
  local live prev n=0 dir sha
  live="$(link_target "$WHIN_ROOT/current")"
  prev="$(link_target "$WHIN_ROOT/previous")"
  # Newest first (a release folder is touched when it goes live).
  while IFS= read -r dir; do
    sha="$(basename "$dir")"
    n=$((n + 1))
    if (( n <= KEEP )) || [[ "$sha" == "$live" || "$sha" == "$prev" ]]; then continue; fi
    echo "removing old release $sha"
    rm -rf "$dir" "$RELEASES/$sha.tar.gz"
    docker image rm "whin-mkt-api:$sha" "whin-mkt-web:$sha" >/dev/null 2>&1 || true
  done < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2-)
  rm -f "$RELEASES"/*.tar.gz
  docker image prune -f >/dev/null
  docker builder prune -f --filter until=168h >/dev/null || true
}

activate() {
  local sha="$1" dir="$RELEASES/$1"
  [[ "$sha" =~ ^[0-9a-f]{7,40}$ ]] || die "not a commit id: $sha"
  [[ -f "$dir/deploy/docker-compose.prod.yml" ]] || die "$dir is not an unpacked release."
  [[ -f "$ENV_FILE" ]] || die "$ENV_FILE is missing. Make it first: bash $dir/deploy/scripts/make-env.sh"
  chmod 600 "$ENV_FILE"

  step "Building images for $sha (this takes a few minutes)"
  WHIN_RELEASE="$sha" dc_for "$dir" build --pull api web

  step "Database and mailbox"
  dc_for "$dir" up -d --wait --wait-timeout "$WAIT_TIMEOUT" postgres mailpit

  step "Migrations"
  WHIN_RELEASE="$sha" dc_for "$dir" run --rm --no-deps -T api node scripts/migrate.ts

  local live
  live="$(link_target "$WHIN_ROOT/current")"
  if [[ -n "$live" && "$live" != "$sha" ]]; then
    ln -sfn "releases/$live" "$WHIN_ROOT/previous.new"
    mv -T "$WHIN_ROOT/previous.new" "$WHIN_ROOT/previous"
  fi
  go_live "$sha"
  prune
  step "Status"
  status
}

rollback() {
  local prev live
  prev="$(link_target "$WHIN_ROOT/previous")"
  live="$(link_target "$WHIN_ROOT/current")"
  [[ -n "$prev" && -d "$RELEASES/$prev" ]] || die "there is no previous release to go back to."
  for image in "whin-mkt-api:$prev" "whin-mkt-web:$prev"; do
    docker image inspect "$image" >/dev/null 2>&1 || {
      step "Rebuilding the images of $prev"
      WHIN_RELEASE="$prev" dc_for "$RELEASES/$prev" build api web
      break
    }
  done
  echo "Rolling back $live -> $prev (database migrations are NOT undone; they only ever add)."
  if [[ -n "$live" ]]; then
    ln -sfn "releases/$live" "$WHIN_ROOT/previous.new"
    mv -T "$WHIN_ROOT/previous.new" "$WHIN_ROOT/previous"
  fi
  go_live "$prev"
  step "Status"
  status
}

case "${1:-}" in
  activate) [[ -n "${2:-}" ]] || die "usage: release.sh activate <sha>"; activate "$2";;
  rollback) rollback;;
  status) status;;
  *) die "usage: release.sh activate <sha> | rollback | status";;
esac
