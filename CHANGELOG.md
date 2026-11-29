# Changelog

The format is based on [Keep a Changelog](https://keepachangelog.com/).

### Unreleased

- feat(jmap): JMAP core, mail, submission and push
- feat(haraka): createServer, SMTP session on kernel
- feat(haraka): v3 plugins on a compat view of v4
- feat(haraka): haraka CLI, supervisor, drain
- feat(haraka): shared HTTP listener, admin API
- feat(haraka): Prometheus metrics from channels
- feat(outbound): add outbound delivery service
- feat(outbound): add DKIM signing plugin
- feat(imap): framer, parser and encoder
- test(imap): RFC corpus, fuzz and Dovecot oracles
- feat(message-index): MIME tree and message index
- feat(store): AccountStore over pluggable drivers
- feat(store): in-memory driver and conformance kit
- feat(store-sqlite): store processes, group commit
- feat(store-postgres): Postgres mail store driver
- feat(blob-fs, blob-s3): content-addressed blobs
- feat(notify): IPC, Redis and LISTEN/NOTIFY beacons
- feat(core): hook kernel with checks, policy, deny
- feat(core): config/plugins parser, plugin loader
- feat(config): loader with refs, env, reload, watch
- feat(legacy): production v3 hook runner and compat
- feat(legacy): run v3 plugins as kernel definitions
- feat(testing): v4 haraka-test-fixtures, native kit
- perf(bench): kernel micro-benchmarks
- feat(smtp): sans-IO server and client engines
- feat(smtp): v3 reply table as data
- feat(wire): socket driver with TLS and PROXY
- test(smtp): v3 differential, fuzzer, split oracle
- perf(smtp): engine CPU budget runner
- feat: npm workspace with erasable TypeScript config
- feat: Biome lint and format setup
- feat: coverage gate, per package and 100% list
- feat: import-all test for unloaded source files
- feat: node:coverage ignore count and WHY check
- feat: build emitting .js and .d.ts per package
- feat: licence gate with record and exceptions
- feat: log-ID test harness
- feat: SMTP load generator and scenario runner
- feat: pinned Haraka v3.4.2 benchmark baseline
- feat: mitata micro-benchmark suite
- feat: kill -9 crash-loop runner
- feat: fast-check model-test scaffolding
- feat: imaptest docker runner
- feat: Dovecot differential replay
- feat: config schema() with JSON Schema export
- feat: explicit hook-map composition (HarakaHooks)
- feat: lifecycle hook kind
- feat: definePlugin accepts a DSL shape or schema
- feat: queue delayed event, terminal-event rule
- refactor!: drop ctx.onUndo
- ci: GitHub workflow for Node 24.12, 26, 27
- docs: AGENTS.md v4 rules
