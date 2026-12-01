#!/usr/bin/env bash
# KumoMTA (Apache-2.0): official image + docs.kumomta.com. See ../COMPETITORS.md.
# SMTP in on $SMTP_PORT for example.com, spooled in <datadir>/spool, relayed to $SINK_HOST:$SINK_PORT.
# Default spool: LocalDisk with flush=true, the configuration that syncs before 250. SPOOL_KIND=RocksDB (the
# recommended spool) and SPOOL_FLUSH=false select the faster, unsynced variants.
source "$(dirname "${BASH_SOURCE[0]}")/../common.sh"

IMAGE=ghcr.io/kumocorp/kumomta:2026.09.29-b90d8bc1@sha256:44b4b1da88c506630ac2fa6a064db60b2afe23fca862a52823223045564a839c
NAME="$NAME_PREFIX-kumomta"

start() {
  local data
  data="$(mkdir -p "$1" && cd "$1" && pwd)"
  require_sink
  stop_container
  mkdir -p "$data/spool"
  chmod 0777 "$data/spool"
  stage_tls "$data"
  docker run -d --name "$NAME" --network host --ulimit nofile=65536:65536 \
    -e BIND="$BIND" -e SMTP_PORT="$SMTP_PORT" -e HTTP_PORT="$ADMIN_PORT" -e SINK_HOST="$SINK_HOST" -e SINK_PORT="$SINK_PORT" \
    -e OUTBOUND_CONCURRENCY="${OUTBOUND_CONCURRENCY:-50}" -e SPOOL_KIND="${SPOOL_KIND:-LocalDisk}" -e SPOOL_FLUSH="${SPOOL_FLUSH:-true}" -e MIN_FREE_SPACE="${MIN_FREE_SPACE:-10%}" \
    -v "$EC2_DIR/kumomta/init.lua:/opt/kumomta/etc/policy/init.lua:ro" \
    -v "$data/spool:/var/spool/kumomta" -v "$data/tls:/etc/kumo-tls:ro" "$IMAGE" >/dev/null
  wait_port "$SMTP_PORT" 60
  printf '{"server":"kumomta","smtp":%d,"admin":%d}\n' "$SMTP_PORT" "$ADMIN_PORT"
}

kcli() { docker exec "$NAME" kcli --endpoint "http://$(probe_host):$ADMIN_PORT" "$@"; }

# reference/kcli/suspend and faq/flush_queue: suspend every queue, then cancel the suspension and flush.
hold() { kcli suspend --everything --reason bench-hold --duration 1d >/dev/null; }
release() {
  local id
  for id in $(kcli suspend-list | grep -o '"id": *"[^"]*"' | cut -d'"' -f4); do
    kcli suspend-cancel --id "$id" >/dev/null
  done
  kcli rebind --everything --always-flush --reason bench-release >/dev/null
}

case "${1:-}" in
  start) start "${2:?usage: run.sh start <datadir>}" ;;
  stop) stop_container ;;
  hold) hold ;;
  release) release ;;
  pid) container_pid_of kumod ;;
  pids) container_pids ;;
  *) echo "usage: run.sh start <datadir> | stop | hold | release | pid | pids" >&2; exit 2 ;;
esac
