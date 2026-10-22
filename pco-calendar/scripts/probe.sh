#!/usr/bin/env bash
# Confirm the stored token works: who it authenticates as, which organization, and
# the current rate-limit headers. Read-only (GET only). Run through the loader:
#
#   ./scripts/with-pco.sh ./scripts/probe.sh
set -euo pipefail

: "${PCO_APP_ID:?run via ./scripts/with-pco.sh}"
: "${PCO_SECRET:?run via ./scripts/with-pco.sh}"

BASE=https://api.planningcenteronline.com
UA="pco-calendar (+https://github.com/tg-dd/parish-bulletin-builder)"
hdr="$(mktemp)"; trap 'rm -f "$hdr"' EXIT

# Credentials go to curl on stdin as a config line, never in argv.
pco_get() {
  printf 'user = "%s:%s"\n' "$PCO_APP_ID" "$PCO_SECRET" |
    curl -sS -K - -A "$UA" -H 'X-PCO-API-Version: 2026-06-22' -D "$hdr" "$BASE$1"
}

me="$(pco_get /calendar/v2/me)"
echo "$me" | jq -r 'if .errors then "error: \(.errors|tostring)" else "person: \(.data.attributes.name // .data.attributes.first_name) (id \(.data.id))" end'
grep -i '^x-pco-api-request-rate' "$hdr" | tr -d '\r'

events="$(pco_get '/calendar/v2/events?per_page=1')"
echo "$events" | jq -r '"events visible: \(.meta.total_count // "?")"'
