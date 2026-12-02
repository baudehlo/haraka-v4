# t1-smtp requests (shared root files)

- `coverage.config.json` `full`: add `"packages/protocols/wire/src/proxy.ts"` (the PROXY parser is pure; it is at 100% now).
- `package.json` scripts:
  - `"bench:smtp": "node bench/smtp/budget.ts"`
  - `"conformance:smtp-diff": "node conformance/smtp/diff.ts"`
- `CHANGELOG.md`:
  - `feat(smtp): sans-IO server and client engines`
  - `feat(smtp): v3 reply table as data`
  - `feat(wire): socket driver with TLS and PROXY`
  - `test(smtp): v3 differential, fuzzer, split oracle`
  - `perf(smtp): engine CPU budget runner`
- `test/conformance/smtp.test.ts` lives in the shared `test/` tree (tests of `conformance/smtp/`); please keep it.
