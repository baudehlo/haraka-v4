# Shared by the competitor run.sh scripts; see COMPETITORS.md for the contract.
# Env: BIND (listen address, default 0.0.0.0), PORT_BASE (local tests: ports become PORT_BASE+25/+24/+43/+80/+81),
# NAME_PREFIX (container name prefix, default haraka-bench), TLS_CERT / TLS_KEY (PEM files).

set -euo pipefail

EC2_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIND="${BIND:-0.0.0.0}"
NAME_PREFIX="${NAME_PREFIX:-haraka-bench}"
TLS_CERT="${TLS_CERT:-$EC2_DIR/tls/cert.pem}"
TLS_KEY="${TLS_KEY:-$EC2_DIR/tls/key.pem}"

if [[ -n "${PORT_BASE:-}" ]]; then
  SMTP_PORT=$((PORT_BASE + 25)) LMTP_PORT=$((PORT_BASE + 24)) IMAP_PORT=$((PORT_BASE + 43))
  HTTP_PORT=$((PORT_BASE + 80)) ADMIN_PORT=$((PORT_BASE + 81))
else
  SMTP_PORT=2525 LMTP_PORT=2424 IMAP_PORT=1143 HTTP_PORT=8080 ADMIN_PORT=8081
fi

# Address the host uses to reach a listener bound to $BIND.
probe_host() { [[ "$BIND" == "0.0.0.0" ]] && echo 127.0.0.1 || echo "$BIND"; }

wait_port() {
  local port=$1 deadline=$((SECONDS + ${2:-60})) host
  host=$(probe_host)
  until (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; do
    ((SECONDS < deadline)) || { echo "port $port did not open" >&2; docker logs --tail 30 "$NAME" >&2 || true; return 1; }
    sleep 0.2
  done
}

require_sink() {
  : "${SINK_HOST:?SINK_HOST (an IP address) is required}" "${SINK_PORT:?SINK_PORT is required}"
}

# Copies the certificate into the data directory, readable by the container's unprivileged user.
stage_tls() {
  mkdir -p "$1/tls"
  install -m 0644 "$TLS_CERT" "$1/tls/cert.pem"
  install -m 0644 "$TLS_KEY" "$1/tls/key.pem"
}

# Host PID of the container process whose command name is $1.
container_pid_of() { docker top "$NAME" -eo pid,comm | awk -v c="$1" '$2 == c { print $1; exit }'; }

# Every host PID in the container, for summing CPU/RSS over multi-process servers.
container_pids() { docker top "$NAME" -o pid | tail -n +2; }

stop_container() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
