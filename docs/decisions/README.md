# Key decisions

One place to find every decision that shapes Haraka v4, so any of them can be revisited. Each row says where the
detail lives. Newest last.

Sources: the design set in `/Users/matt/Dev/research/haraka-v4-2026/` (00 §9, 07 §11, 08 §11) and
`docs/wp0/decisions-needed.md` (interface and build decisions, B1–B7).

## Overnight build, 2026-11-28 → 29 (made by the orchestrating agent; Matt S. asked for autonomous decisions)

| # | Decision | Why | How to change it |
|---|---|---|---|
| N1 | Every test run has a per-test timeout of 300 s (`coverage.config.json` `testTimeoutMs`, `npm test`) | A hung wire test stalled CI for 1.7 h; a hang must fail the run | Edit `testTimeoutMs` |
| N2 | Build order: server assembly + inbound, outbound, IMAP session, auth/directory, JMAP, webmail and the blob pack format run in parallel; Sieve, search drivers, admin UI/onboarding/autoconfig and packaging follow | Each pair of waves depends only on merged interfaces | `docs/overnight/PLAN.md` |
| N3 | Protocol packages export a service factory; only the `haraka` package composes services into a server | One owner for assembly avoids merge conflicts and keeps `HarakaHooks`-style composition (WP0 #2) | `docs/overnight/PLAN.md` §Contracts |
| N4 | Webmail is a JMAP-only SPA following Fastmail's interaction patterns; it starts from `root-fr/jmap-webmail` (MIT) if its code fits, otherwise a fresh build | Matt S.: Fastmail's UI is the guideline; JMAP-only per 07 T7; MIT fork base exists (verified licence MIT, TypeScript, 2026-09) | `docs/webmail/DECISIONS.md` |
| N5 | Threading: threadId = hash(account id + thread root), root = References[0] ?? In-Reply-To ?? Message-ID. Set when a message is stored, never changed (RFC 8621) | No lookup, no driver changes, works across all store drivers tonight | Replace with a Message-ID → thread index in the drivers (merges replies whose References omit the root, but not parents that arrive late, because thread ids are immutable) |
| N6 | On a full run the coverage gate fails if any source file is missing from the report | An empty V8 coverage file once made the gate pass with 0 files | `requireAll` in tools/coverage/run.ts |
| N7 | Child processes that tests SIGKILL (servers under test, bench process groups, store processes in kill tests) run without NODE_V8_COVERAGE | A killed child's empty coverage file makes node:test drop the whole report | `withoutCoverage` in conformance/lib/spawn.ts |
| N8 | Tests bind port 0 (an OS-chosen port) and read the real port back; the per-agent port ranges are only for long-running dev servers and examples | A fixed test port collided between main's CI and the owning agent's worktree (EADDRINUSE 21950) | Rule in AGENTS.md |
| N9 | Test runs use `--test-force-exit` | packages/jmap/test/lifecycle.test.ts kept its process alive after its tests (a leaked handle) and stalled main's CI for 15+ min; the leak itself is fixed by the owner | Remove the flag in tools/coverage/run.ts once no package leaks handles |
| N10 | npm install scripts stay unapproved (esbuild's postinstall included); esbuild runs from its optional platform package | Supply-chain hygiene; CI and the webmail build pass without it | `npm install-scripts approve esbuild` |
