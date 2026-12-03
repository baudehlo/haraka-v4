# sec-deep-core status

## Done
- Audited all owned packages (`auth`, `onboard`, `autoconfig`, `webmail/src`, `admin-ui/src`, `kernel/{core,config,haraka,legacy}`, `storage/**`).
- Fixed 9 systemic security findings (SD1–SD9) at shared choke points with TDD exploit/regression tests written first.
- Documented findings, decisions, and CHANGELOG requests in `docs/sec-deep-core/`.

## Verification
- `npm run ci`: PASS (exit 0) — lint, format, typecheck, full test suite (without `--test-force-exit`), ReDoS gate, licence gate, coverage gate (100% on full list including `config`, `store`, `notify`, `groupware`; >=95% everywhere), and `npm run build`.

## Re-run commands
- `npm run ci`
- `timeout 120 npm run test:file -- packages/services/auth/test/{web,oauth}.test.ts packages/storage/groupware/test/codec-jscalendar.test.ts packages/kernel/config/test/loader.test.ts packages/kernel/core/test/public-net.test.ts packages/kernel/haraka/test/{http-limits,admin}.test.ts packages/services/onboard/test/{responder-listener,service}.test.ts packages/services/webmail/test/sanitise.test.ts packages/storage/notify/test/{ipc,resp}.test.ts packages/storage/store-sqlite/test/sqlite.test.ts packages/storage/store/test/sharing-units.test.ts`
