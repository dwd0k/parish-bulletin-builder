#!/usr/bin/env bash
# Read-only GET against the Planning Center Calendar API; prints the JSON body.
# Refuses any path outside /calendar/v2 (the token is scoped to Calendar by
# agreement). Run through the loader:
#
#   ./scripts/with-pco.sh ./scripts/pco_get.sh '/calendar/v2/feeds?per_page=100'
set -euo pipefail

: "${PCO_APP_ID:?run via ./scripts/with-pco.sh}"
: "${PCO_SECRET:?run via ./scripts/with-pco.sh}"
[ $# -eq 1 ] || { echo "usage: $0 /calendar/v2/<path>" >&2; exit 1; }
case "$1" in
  /calendar/v2/*) ;;
  *) echo "refusing: only /calendar/v2 paths" >&2; exit 1 ;;
esac

# Credentials go to curl on stdin as a config line, never in argv.
printf 'user = "%s:%s"\n' "$PCO_APP_ID" "$PCO_SECRET" |
  curl -sS -g -K - -A "pco-calendar (+https://github.com/tg-dd/parish-bulletin-builder)" \
    -H 'X-PCO-API-Version: 2026-06-22' "https://api.planningcenteronline.com$1"
