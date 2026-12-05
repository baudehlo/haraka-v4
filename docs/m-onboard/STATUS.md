# m-onboard STATUS

Branch `m-onboard` (from main a345df8d): onboard/ACME and quickstart fixes from the live install at
mail.baudehlo.com. Decisions: docs/s-admin/DECISIONS.md A27–A29. Changelog lines: [requests.md](requests.md).

## Done

One commit per item, each with a test that failed before it.

1. **ACME at start covers every hosted domain** (`packages/services/onboard/src/service.ts`). With `[acme] enabled`,
   `start()` orders one certificate for `config/me` and `mta-sts.`, `autoconfig.`, `autodiscover.` of every domain the
   server hosts: the directory's local domains (`admin.listDomains`), else smtp.ini `host_list` through `readSmtpConfig`
   (now exported from `haraka`). Names a stored certificate or a pending order covers are left out; none left, no order.
   Tests: `test/service-acme.test.ts`.
2. **SRV "." prints as "."** (`src/records.ts` `zoneFile`): the trailing dot is added only to a target without one.
   Test: `test/records.test.ts`.
3. **`--password-file <path>`** (`packages/kernel/bundle`): the generated or given password goes into the file (0600,
   set again after writing) instead of the output; the output says `password: written to <path>`. Tests:
   `test/quickstart.test.ts`, `test/cli.test.ts`; README.
4. **Quickstart builds the UI apps; the runtime error says what to run as whom.** After the install, quickstart runs
   `npm run build:ui` in `@haraka/webmail` and `@haraka/admin-ui` when they are source checkouts beside it and
   writable; otherwise it prints the command and the owner and goes on. `buildUi` builds into a sibling directory
   and swaps it in by rename. A failed build at start names the command (`cd <pkg> && npm run build:ui`, or the build
   script for another assets directory) and the user (the owner of the directory, by name). Tests: the bundle tests,
   `webmail/test/service.test.ts`, `admin-ui/test/service.test.ts`.
5. **Admin token on the onboard API.** `/api/v1/onboard` takes `Authorization: Bearer <http.ini [admin] token or
   admin.token>` as an operator (timing-safe compare, before the session check). The server provides the token as
   `adminTokenRef` (`haraka`). Test: `test/service.test.ts` over the real server; tenant scoping and CSRF tests
   unchanged.

## Surface, not changed

- One ACME order with every name: Let's Encrypt takes 100 names per certificate (about 33 domains). Larger installs
  need chunking (A27).
- The Docker entrypoint still passes `HARAKA_ADMIN_PASSWORD` as `--password`, so the first start's output (docker
  logs) has it; `--password-file /data/admin.password` would change the compose UX, left for the maintainer.

## Re-run

```sh
timeout 120 npm run test:file -- packages/services/onboard/test/*.test.ts packages/kernel/bundle/test/*.test.ts packages/services/webmail/test/service.test.ts packages/services/admin-ui/test/service.test.ts
npm run ci
```
