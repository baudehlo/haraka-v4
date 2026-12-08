# w-split: plan for the `haraka` / `haraka-suite` package split

Spec: [docs/npm/PUBLISHING.md](../npm/PUBLISHING.md). Status: analysis done, nothing moved yet.

## Findings that change the package lists in the task

1. **`@haraka/message-index` is the MIME parser the MTA needs.** `haraka` parses the SMTP body with
   `messageIndexer` (plugin `needs: ['body']`), decodes headers with `decodeWords`, and plugin-bundled's body text
   reads `MimeTree`. It depends only on `@haraka/core` and nothing third-party. Plan: it stays in `haraka`'s closure.
2. **The v3 `auth/*` plugins need the SASL engine of `@haraka/auth`.** `auth_flat_file`, `auth_proxy` and
   `auth_vpopmaild` (plugin-bundled) build an `Authenticator` + `createSaslService`; `outbound` and the SMTP
   session use `directoryServiceRef`/`saslServiceRef`. `@haraka/auth` itself pulls `@haraka/store`, `jose`, `ldapts`,
   `pg`. Plan: a new MTA package **`@haraka/sasl`** (core-only deps) takes `sasl.ts`, `directory.ts` (the
   `DirectoryBackend` interface), `refs.ts`, `password.ts`, `sasl/*`; `@haraka/auth` re-exports it, so no suite
   import changes.
3. MTA packages import suite packages today: `outbound` (deliver: sender-auth note helpers; auth: directory ref),
   `mailauth` (deliver: `junk_classify` on `deliver_classify`, `deliveryLogContext` for the ARC sealer), `rspamd`
   (store: `rspamd_learn` on `message_moved`), plugin-bundled (auth, message-index).

## Seam (decision N46)

- `haraka` defines a `HarakaExtension` and takes a list of them: `createServer({ …, extensions })` and
  `main(argv, io, extensions)`. An extension contributes: service factories by `config/services` name, hook-table
  entries for the hooks its services fire, built-in plugins (lazy), a pre-fork step for the supervisor (the shared
  store process), and CLI commands. `haraka` imports nothing from the suite.
- `haraka-suite` (`packages/kernel/suite`) exports `suite: HarakaExtension`, its own `createServer` (haraka's, with
  the suite extension and the library-mode `store` option) and its CLI. It owns `store-service.ts`,
  `deliver-service.ts`, the `@haraka/dav` factory, the IMAP/store/deliver/iMIP hook entries and `SuiteHooks`,
  `imip` and `rspamd_learn`, and the commands `auth`, `blob`, `store verify`, `mcp`, `quickstart`.
- Seams `haraka` owns and the suite provides (structural interfaces, refs defined once on the MTA side):
  operator web sign-in for the admin API (`operatorAuthRef`, the auth service provides its `WebAuth`), local
  delivery (`recipientCheckRef`, `directDeliverRef` and their narrow types move to `haraka`; deliver imports them),
  the submission sender check's sharing rights (`submitterRef`; without it: the principal's own addresses, as now).
  Pure helpers the MTA uses move down: deliver's `sender.ts` and `deliveryLogContext` → `@haraka/queue`,
  sieve's `srs.ts` → `@haraka/queue` (the session un-wraps SRS bounces; `deliver.ini [srs]` as now).
- `HarakaHooks` becomes core + SMTP + outbound; `SuiteHooks` (haraka-suite) adds IMAP, store, deliver, iMIP.
  `junk_classify` moves from mailauth to deliver (it is a delivery-time plugin), `rspamd_learn` to haraka-suite.
- A suite name in `config/services` (`store`, `deliver`, a suite `@haraka/*` package) without the suite installed
  fails boot: `config/services names store: install haraka-suite`.
- CLI: `haraka`'s bin, run as a process, hands argv to `haraka-suite`'s CLI when that resolves from its install
  (the only place `haraka` names the suite, by string); `haraka-suite` declares the bin `haraka-suite` only (a second
  `haraka` bin fails a global install next to `haraka` with EEXIST). `npx haraka` runs the suite CLI in a suite install
  and the MTA CLI otherwise.
- Enforcement: `test/package-split.test.ts` (in `npm run ci`): the workspace dependency closure of `haraka` holds no
  package `haraka-suite` depends on, and every import (static, dynamic, type) in a closure package's `src/` names a
  package that package declares.

## Order (one commit each)

1. `@haraka/sasl` split. 2. Move MTA helpers down (sender auth, SRS, log context, delivery refs, channel types).
3. Extension seam in `haraka` + `haraka-suite` package; move store/deliver/DAV wiring, hooks and CLI commands; move
   suite tests' imports. 4. Enforcement test. 5. SPF private-IP parity (independent; can go first).
6. Docs: READMEs, PUBLISHING.md checklist, v3-to-v4.md, decisions.
