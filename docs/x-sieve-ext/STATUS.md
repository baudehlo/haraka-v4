# x-sieve-ext STATUS

Branch `x-sieve-ext` (from `main` at `bbb99ac6`). Implements the four remaining Sieve extensions/gaps listed in
`packages/protocols/sieve/README.md`. Decisions: [DECISIONS.md](DECISIONS.md). Shared-file requests:
[requests.md](requests.md).

## Done

1. **`mboxmetadata` and `servermetadata` (RFC 5490 §4)**:
   - Added `mboxmetadata` and `servermetadata` to `EXTENSIONS` and `IMAPSIEVE_EXTENSIONS`.
   - Compiled and evaluated `metadata`, `metadataexists`, `servermetadata`, and `servermetadataexists` with all match
     types (`:is`, `:contains`, `:matches`, `:regex`, `:value`, `:count`, `:list`) and comparators.
   - Added `metadata?: (mailbox: string | null, annotation: string) => MaybePromise<string | null>` to
     `SieveEnvironment` and shared helper `readSieveMetadata` / `isHiddenMetadataKey` in `src/metadata.ts`.
   - Wired `createSieveRunner` (including shared mailboxes via `opts.shared.target`) and `createImapSieveRunner`
     (via actor-scoped `store` / `MailView`), hiding `/private/vendor/haraka/*` internal secrets.
2. **`redirect :list` (RFC 6134 §2.2)**:
   - Allowed `:list` on `redirect` under `require "extlists"`.
   - Added `listValues` seam to `SieveEnvironment`, `SieveRunnerOptions`, `ImapSieveOptions`, and `sieveDeliverySeams`.
   - Expands to deduplicated valid recipients, rejects control chars via `hasControl`, enforces `maxRedirects`, and
     remains caught by `sendingCommands()` for MCP M25.
3. **`redirect-dsn` `:notify` and `:ret` (RFC 6009 §4)**:
   - Added `redirect-dsn` to `EXTENSIONS` and `IMAPSIEVE_EXTENSIONS`.
   - Compile-time and runtime validation + uppercase normalization of `:notify` and `:ret`.
   - Added optional `notify?: string` and `ret?: 'FULL' | 'HDRS'` to `SieveResultAction`, `@haraka/deliver`
     `SieveAction` / `ForwardRequest`, and `createQueueForward` (`rcpt.params.NOTIFY`, `mailParams.RET`, `dsn.ret`).
   - Enforces backscatter D4/D6 downgrade when `!senderVerified(req.item)` (strips `SUCCESS` → `NEVER`, downgrades
     `RET=FULL` → `HDRS`).
4. **Pluggable non-`mailto` `enotify` methods (RFC 5435)**:
   - Exported `NotifyMethodHandler` and `NotifyContext`; wired `notifyMethods` across `SieveEnvironment`,
     `SieveRunnerOptions`, `ImapSieveOptions`, and `sieveDeliverySeams`.
   - `valid_notify_method`, `notify_method_capability`, and `notify` dispatch consult registered handlers while
     rejecting control characters (`hasControl`) and unsafe schemes (`javascript`, `data`, `file`, `vbscript`).
   - Extended `sendingCommands(script, { notifySchemes? })` so deployments with custom schemes can enforce M25 on them
     while keeping default `['mailto']` behaviour.
5. **Docs & tests**:
   - Added `packages/protocols/sieve/test/extensions.test.ts` (15 tests across all 4 extensions and security invariants).
   - Updated `packages/protocols/sieve/README.md` and `docs/s-sieve/STATUS.md`.

## Gaps

- External list back ends (`extlists` seam only) and built-in non-`mailto` transports (`notifyMethods` seam only) remain
  deployment-provided seams.
- RFC 6009 §5 (`redirect-deliverby`) is out of scope.

## Verification

- `npm run ci` passed (0 errors, 0 lint warnings, build & licences & coverage gate ok):
  - `packages/protocols/sieve` (22 files): 99.63% lines, 97.28% branches, 98.86% functions.
  - `packages/services/deliver` (12 files): 99.85% lines, 97.77% branches, 98.62% functions.
  - 100% list: 100.00% lines / branches / functions across all 17 entries.

## Re-run

```sh
node --test 'packages/protocols/sieve/test/**/*.test.ts' 'packages/services/deliver/test/**/*.test.ts' 'packages/protocols/mcp/test/pim.test.ts'
npm run ci
```
