#!/usr/bin/env bash
# Haraka v4 relay with queue.ini fsync=false: NOT durable. Like for like with v3, whose queue never fsyncs; not a product
# setting. Relay rows and outbound-drain only (MODE=relay).
SERVER=haraka-v4-nofsync QUEUE_FSYNC=false MODE=relay exec "$(dirname "${BASH_SOURCE[0]}")/../haraka-v4/run.sh" "$@"
