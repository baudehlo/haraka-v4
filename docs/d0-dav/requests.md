# d0-dav requests to other owners

| # | To | Request | Why |
| --- | --- | --- | --- |
| R1 | parent (root files) | `coverage.config.json` `full`: add `packages/storage/groupware/src/**` and `packages/protocols/dav/src/{paths,privileges}.ts` | the groupware contract is the calendar half of the store contract (already 100%); the URL and privilege helpers are pure. Both are at 100% now |
| R2 | parent | `CHANGELOG.md`: `feat: add @haraka/groupware and @haraka/dav contracts` | new packages |
| R3 | parent | `test/shipped-config.test.ts`: add `['dav.ini', davConfigShape]` from `@haraka/dav` | every shipped shape validates empty; the dav package test checks it too |
| R4 | parent | `docs/decisions/README.md`: link `docs/d0-dav/DECISIONS.md` | the per-area index |
| R5 | s-server (when D6 lands) | compose `ImipHooks` into `HarakaHooks` and add a ContextSpec for `ImipContext` (target `ImipEvent`) | the iMIP hooks need the kernel to build their context, as `StoreHooks`' `AccountContext` does |
| R6 | s-server (when D4 lands) | list `davService` in `config/services` and serve `dav.ini` | only s-server composes services (N3) |
| R7 | s-jmap / D7 | `jmap.ini [calendars] enabled = true`, advertising `urn:ietf:params:jmap:calendars` (+ `:parse`, `principals:availability`) only when on | draft-35 behind a capability flag (09 §9.3) |
