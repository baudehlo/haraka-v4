# tf-kernel: timing and date sweep (kernel, wire, smtp, services, plugins, test/)

Same classes as docs/tf-storage/FINDINGS.md: (1) timing as synchronisation, (2) timing as assertion, (3) dates that
depend on now, (4) environment. Shared helpers: `bounded`, `waitFor`, `waitForEvent`, `closedPort` in
`@haraka/testing`.

Production fixes:
- `createServer` releases what it opened when boot fails (queue, plugin shutdown steps, config watchers, metrics,
  started services). A failed boot left the FS queue open; its async mkdir raced the CLI test runner's `rmSync`
  (`ENOTEMPTY` in `cli-test.test.ts` "returns non-zero on fatal errors").
- auth and store-service read the clock service; `closedPort` binds through `listenTcp`.
- `plugins/external` ndjson transport scans for newlines linearly (was quadratic).

Commits:
- 6188cefe test: leave conformance runner tests to tf-protocols
- 244deb3c test: wait for events, not time, in wire and smtp
- 08e4e683 test: wait for events, not time, in outbound, deliver, auth and plugins
- 88b0284a fix(external): linear newline scan in ndjsonTransport
- c0efee60 chore: declare @haraka/testing where tests use it
- ddea3907 test: wait for events, not time, in kernel, legacy, config and root tests
- the `packages/kernel/haraka/test` sweep (this commit): sleeps replaced by `waitFor`/`bounded`/events.

Verified: changed files 20x and 10x under load, a Linux `--cpus 2` container run, full `npm run ci` on `main` after
the merge.
