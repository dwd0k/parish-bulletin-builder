#!/usr/bin/env bash
# Load the Planning Center Personal Access Token from the macOS login keychain into
# the environment of the command that follows, and run it. Nothing is written to
# disk and no value is printed.
#
#   ./scripts/with-pco.sh ./scripts/probe.sh
#
# Each keychain item pco-calendar-<x> is exported as PCO_<X> (pco-calendar-app-id
# becomes PCO_APP_ID). Populate the keychain with ./scripts/store-secrets.sh.
# Fails closed: a missing or empty item exits non-zero and runs nothing.
set -euo pipefail

die() { printf '%s\n' "$*" >&2; exit 1; }
[ $# -gt 0 ] || die "usage: $0 <command> [args...]"

for svc in pco-calendar-app-id pco-calendar-secret; do
  var="PCO_$(printf '%s' "${svc#pco-calendar-}" | tr 'a-z-' 'A-Z_')"
  val="$(security find-generic-password -a "$USER" -s "$svc" -w 2>/dev/null)" \
    || die "keychain item '$svc' not found -- run ./scripts/store-secrets.sh"
  [ -n "$val" ] || die "keychain item '$svc' is empty"
  export "$var=$val"
done
unset val

exec "$@"
