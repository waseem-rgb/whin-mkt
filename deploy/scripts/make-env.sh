#!/usr/bin/env bash
# On the server: make /opt/whin-mkt/.env.prod (mode 600) from deploy/env.prod.template.
#
#   make-env.sh                         first time: generate secrets, ask for the owner's values
#   make-env.sh --set-mailbox-password  change only the test-mailbox password (then restart caddy)
#   make-env.sh --set-resend-key        change only RESEND_API_KEY (then restart api)
#
# The owner's values are asked for (typed hidden where secret), or read from these variables of the
# calling shell: RESEND_API_KEY, PLATFORM_ADMIN_EMAILS, MAILBOX_PASSWORD, ACME_EMAIL.
# Secrets are generated with openssl rand. Nothing secret is printed, and secrets never appear on a
# command line (ps); the mailbox password is hashed by `caddy hash-password` reading it from stdin.
set -euo pipefail
shopt -u patsub_replacement 2>/dev/null || true

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="${WHIN_ENV_TEMPLATE:-$here/../env.prod.template}"
ENV_FILE="${WHIN_ENV_FILE:-/opt/whin-mkt/.env.prod}"
CADDY_IMAGE="${CADDY_IMAGE:-caddy:2-alpine}"

die() { echo "make-env: $*" >&2; exit 1; }

# Ask for a value unless the variable is already set. $1 name, $2 question, $3 "secret" to hide typing.
ask() {
  local name="$1" question="$2" hidden="${3:-}" value="${!1:-}"
  if [[ -z "$value" ]]; then
    [[ -r /dev/tty ]] || die "$name is not set and there is no terminal to ask on."
    if [[ "$hidden" == secret ]]; then
      read -r -s -p "$question: " value < /dev/tty; echo > /dev/tty
    else
      read -r -p "$question: " value < /dev/tty
    fi
  fi
  [[ -n "$value" ]] || die "$name may not be empty."
  # Written into the env file as is (the mailbox password is only hashed, so any character is fine).
  [[ "$name" == MAILBOX_PASSWORD || "$value" != *[\"\'\$\\\`[:space:]]* ]] || die "$name may not contain quotes, \$, backslashes or spaces."
  printf -v "$name" '%s' "$value"
}

gen() { openssl rand -hex 32; }

mailbox_hash() {
  local hash
  hash="$(printf '%s\n' "$MAILBOX_PASSWORD" | docker run --rm -i "$CADDY_IMAGE" caddy hash-password 2>/dev/null | tail -n 1)"
  [[ "$hash" == \$2* ]] || die "caddy hash-password did not return a bcrypt hash."
  printf '%s' "$hash"
}

# Replace one KEY=... line in the env file (value written as given, without echoing it).
set_line() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp "$ENV_FILE.XXXXXX")"
  chmod 600 "$tmp"
  local found=0 line
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == "$key="* ]]; then printf '%s=%s\n' "$key" "$value"; found=1; else printf '%s\n' "$line"; fi
  done < "$ENV_FILE" > "$tmp"
  [[ $found == 1 ]] || printf '%s=%s\n' "$key" "$value" >> "$tmp"
  mv "$tmp" "$ENV_FILE"
}

umask 077

case "${1:-}" in
  --set-mailbox-password)
    [[ -f "$ENV_FILE" ]] || die "$ENV_FILE does not exist yet: run make-env.sh without options first."
    ask MAILBOX_PASSWORD "New test-mailbox password (hidden)" secret
    set_line MAILBOX_PASSWORD_HASH "'$(mailbox_hash)'"
    echo "Mailbox password changed in $ENV_FILE. Apply it: dc.sh up -d --force-recreate caddy"
    exit 0
    ;;
  --set-resend-key)
    [[ -f "$ENV_FILE" ]] || die "$ENV_FILE does not exist yet: run make-env.sh without options first."
    ask RESEND_API_KEY "New Resend API key (hidden)" secret
    [[ "$RESEND_API_KEY" == re_* ]] || die "A Resend API key starts with re_."
    set_line RESEND_API_KEY "$RESEND_API_KEY"
    echo "Resend key changed in $ENV_FILE. Apply it: dc.sh up -d --force-recreate api"
    exit 0
    ;;
  '') ;;
  *) die "unknown option $1 (use --set-mailbox-password or --set-resend-key)";;
esac

if [[ -e "$ENV_FILE" ]]; then
  chmod 600 "$ENV_FILE"
  echo "$ENV_FILE already exists: left as it is (mode 600). Delete it first to make a new one."
  exit 0
fi
[[ -f "$TEMPLATE" ]] || die "template not found: $TEMPLATE"
command -v openssl >/dev/null || die "openssl is needed."
command -v docker >/dev/null || die "docker is needed (to run caddy hash-password)."

ask PLATFORM_ADMIN_EMAILS "Platform admin email(s), comma separated"
[[ "$PLATFORM_ADMIN_EMAILS" =~ ^[^@,]+@[^@,]+\.[^@,]+(,[^@,]+@[^@,]+\.[^@,]+)*$ ]] || die "PLATFORM_ADMIN_EMAILS must be a comma list of emails."
ACME_EMAIL="${ACME_EMAIL:-${PLATFORM_ADMIN_EMAILS%%,*}}"
[[ "$ACME_EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "ACME_EMAIL must be an email address."
ask RESEND_API_KEY "Resend API key (hidden)" secret
[[ "$RESEND_API_KEY" == re_* ]] || die "A Resend API key starts with re_."
ask MAILBOX_PASSWORD "Test-mailbox password for testers (hidden)" secret
MAILBOX_HASH="$(mailbox_hash)"
POSTGRES_PASSWORD_VALUE="$(gen)"
APP_DB_PASSWORD_VALUE="$(gen)"

mkdir -p "$(dirname "$ENV_FILE")"
tmp="$(mktemp "$ENV_FILE.XXXXXX")"
chmod 600 "$tmp"
trap 'rm -f "$tmp"' EXIT
owner_index=0
while IFS= read -r line || [[ -n "$line" ]]; do
  if [[ "$line" != \#* ]]; then
    while [[ "$line" == *__GENERATE__* ]]; do line="${line/__GENERATE__/$(gen)}"; done
    line="${line//__POSTGRES_PASSWORD__/$POSTGRES_PASSWORD_VALUE}"
    line="${line//__APP_DB_PASSWORD__/$APP_DB_PASSWORD_VALUE}"
    line="${line//__ACME_EMAIL__/$ACME_EMAIL}"
    line="${line//__MAILBOX_HASH__/$MAILBOX_HASH}"
    case "$line" in
      PLATFORM_ADMIN_EMAILS=__OWNER__) line="PLATFORM_ADMIN_EMAILS=$PLATFORM_ADMIN_EMAILS"; owner_index=$((owner_index + 1));;
      RESEND_API_KEY=__OWNER__) line="RESEND_API_KEY=$RESEND_API_KEY"; owner_index=$((owner_index + 1));;
    esac
  fi
  printf '%s\n' "$line"
done < "$TEMPLATE" > "$tmp"

if grep -v '^#' "$tmp" | grep -c -E '__(GENERATE|OWNER|POSTGRES_PASSWORD|APP_DB_PASSWORD|ACME_EMAIL|MAILBOX_HASH)__' >/dev/null; then
  die "a placeholder was left in the new file; nothing written."
fi
mv "$tmp" "$ENV_FILE"
trap - EXIT
chmod 600 "$ENV_FILE"
echo "Wrote $ENV_FILE (mode 600): secrets generated, $owner_index owner values set. Nothing secret was printed."
