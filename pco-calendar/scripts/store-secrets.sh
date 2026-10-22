#!/usr/bin/env bash
# Store the Planning Center Personal Access Token in the macOS login keychain.
# Prompts for the Application ID, then the token's Secret, both at silent prompts;
# values never touch argv or shell history. Prints only names and stored lengths.
#
#   ./scripts/store-secrets.sh          store or replace both items
#   ./scripts/store-secrets.sh --list   show which items exist (no values)
#
# Create the token at https://api.planningcenteronline.com/personal_access_tokens
set -euo pipefail

KC_PUT=/Users/daniel/Code/scripts/kc-put.sh
SERVICES=(pco-calendar-app-id pco-calendar-secret)

if [ "${1:-}" = "--list" ]; then
  for svc in "${SERVICES[@]}"; do
    if security find-generic-password -a "$USER" -s "$svc" >/dev/null 2>&1; then
      echo "present  $svc"
    else
      echo "missing  $svc"
    fi
  done
  exit 0
fi

[ -x "$KC_PUT" ] || { echo "missing $KC_PUT" >&2; exit 1; }
for svc in "${SERVICES[@]}"; do
  echo "== $svc"
  "$KC_PUT" --prompt "$svc" "Planning Center PAT ($svc)"
done
echo "Stored at $(date '+%Y-%m-%d %H:%M'). Verify with: ./scripts/with-pco.sh ./scripts/probe.sh"
