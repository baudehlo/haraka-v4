# s-e2e decisions

| # | Decision | Why | Alternative | How to change it |
| --- | --- | --- | --- | --- |
| E1 | The suite is one file, `conformance/e2e/suite.test.ts`, with its helpers inline; run it with `node --test conformance/e2e/suite.test.ts` | `*.test.ts` is outside the coverage gate and outside `npm test`, so the suite runs on demand and needs no root-file change | Helpers in `conformance/e2e/lib/` plus a coverage exclude and an `e2e` root script | Move helpers out and add `conformance/e2e/**` to `coverage.config.json` `exclude` |
| E2 | The server boots in-process (`createServer` over the quickstart `config/` dir) with a static DNS zone injected. The drain check spawns the real CLI on the same install | The same server the CLI runs; DNS without a network | Spawn the CLI for everything (then DNS must be a real DNS server: conformance/outbound/dns-server.ts) | `before()` / the drain test |
| E3 | A missing quickstart feature fails its test; the suite does not patch the install | The suite tests what users get; each failure is a bug for its owner (bugs.md) | Patch the config, then test the feature | — |
| E4 | The suite makes three operator edits after quickstart: `outbound.ini [relay]` points at a local sink, and `ban.ini` sets `allowlist=192.0.2.0/24` and `ip_threshold=3` | Outbound, DSN and vacation need a reachable remote host. The ban test runs from loopback, which the default allowlist exempts | A fake MX through the DNS zone plus `local_mx_ok` (port 25 is fixed) | `before()` in the suite |
