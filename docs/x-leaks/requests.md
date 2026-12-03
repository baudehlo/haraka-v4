# x-leaks shared-file requests

## `docs/decisions/README.md`

- Mark **N9** resolved: `--test-force-exit` has been removed from `tools/coverage/run.ts` after fixing all production
  and test handle leaks (456/456 test files exit cleanly 2× in a row without it).

## `package.json`

- Consider also removing `--test-force-exit` from the root `test` script (keeping it on `test:file` per `AGENTS.md`).

## `CHANGELOG.md`

- fix(store): stop search indexer before closing store resources
- fix(search-fts5): guard closed process against late spawns and EPIPE
- fix(core): abort pending deny phase when outer phase closes
- fix(wire): clear TLS handshake timer on early peer close
- fix(legacy): run v3 plugin shutdown and stop config watchers on close
- fix(external): abort mtahooks ready() on stop and handle spawn error
- fix(ci): drop --test-force-exit from coverage runner after leak sweep
