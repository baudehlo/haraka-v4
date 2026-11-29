# s-e2e decisions

| # | Decision | Why | Alternative | How to change it |
| --- | --- | --- | --- | --- |
| E1 | The suite is one file, `conformance/e2e/suite.test.ts`, with its helpers inline; run it with `node --test conformance/e2e/suite.test.ts` | `*.test.ts` is outside the coverage gate and outside `npm test`, so the suite runs on demand and needs no root-file change | Helpers in `conformance/e2e/lib/` plus a coverage exclude and an `e2e` root script | Move helpers out and add `conformance/e2e/**` to `coverage.config.json` `exclude` |
| E2 | The server boots in-process (`createServer` over the quickstart `config/` dir) with a static DNS zone injected | The same server the CLI runs; DNS without a network | Spawn `haraka -c <dir>` (needed for the SIGTERM drain check, not built yet) | `before()` in the suite |
| E3 | A missing quickstart feature fails its test; the suite does not patch the install | The suite tests what users get; each failure is a bug for its owner (bugs.md) | Patch the config, then test the feature | — |
