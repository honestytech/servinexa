#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }
[[ $# == 0 ]] || fail "Public origin verification takes no arguments."
origin="https://servinexa.com"
website_origin="https://www.servinexa.com"
directory="$(mktemp -d "${TMPDIR:-/tmp}/servinexa-public-origin.XXXXXX")"
trap 'rm -f -- "$directory/headers" "$directory/body"; rmdir -- "$directory"' EXIT

request() {
  local base="$origin"
  [[ "$1" != / ]] || base="$website_origin"
  curl --silent --show-error --noproxy '*' --proto '=https' \
    --connect-timeout 5 --max-time 20 --dump-header "$directory/headers" \
    --output "$directory/body" --write-out '%{http_code}' "$base$1"
}
no_basic() {
  if grep -qiE '^WWW-Authenticate:[[:space:]]*Basic([[:space:]]|$)' "$directory/headers"; then
    fail "Servinexa still sends an HTTP Basic authentication challenge."
  fi
}
for route in / /login /signup /studio /admin; do
  status="$(request "$route")" || fail "Public route request failed."
  no_basic
  [[ "$status" == 200 ]] || fail "A public UI route did not return HTTP 200."
  if [[ "$route" == / ]]; then
    grep -q 'data-servinexa-public-home' "$directory/body" ||
      fail "The public homepage is not the deployed root page."
  fi
done
for route in /servinexa-api/control/api/platform/me /admin/servinexa-api/control/api/platform/me; do
  status="$(request "$route")" || fail "Private API verification failed."
  no_basic
  [[ "$status" == 401 || "$status" == 403 ]] ||
    fail "An unauthenticated private API did not reject access."
done
printf 'Public homepage opens without Basic authentication; private APIs remain protected.\n'
