#!/bin/sh
# First start: write an install for $HARAKA_DOMAIN into /data (haraka quickstart), then run the server from it.
set -eu
if [ ! -f /data/config/services ]; then
  : "${HARAKA_DOMAIN:?set HARAKA_DOMAIN (the mail domain) for the first start}"
  set -- --dir /data
  [ -n "${HARAKA_HOST:-}" ] && set -- "$@" --host "$HARAKA_HOST"
  [ -n "${HARAKA_ADMIN:-}" ] && set -- "$@" --admin "$HARAKA_ADMIN"
  [ -n "${HARAKA_ADMIN_PASSWORD:-}" ] && set -- "$@" --password "$HARAKA_ADMIN_PASSWORD"
  for ip in ${HARAKA_PUBLIC_IPS:-}; do set -- "$@" --ip "$ip"; done
  node /app/packages/kernel/bundle/dist/cli.js quickstart "$HARAKA_DOMAIN" "$@"
fi
exec node /app/packages/kernel/haraka/dist/cli.js -c /data
