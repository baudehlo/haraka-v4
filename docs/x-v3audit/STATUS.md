# Status (x-v3audit)

## Done
- Audited all 21 Haraka v3 PRs/issues (#3640–#3675 and `haraka-plugin-aliases#25`) against Haraka v4:
  - 15 affected -> fixed with failing tests first across shared choke points
  - 4 immune (verified with code proof + added regression tests where thin)
  - 2 n/a (#3674 outbound XCLIENT, #3656 root privilege drop)
- Commits on `x-v3audit`:
  - `af9bc964`: LMTP partial drop/timeout recovery (#3673), LMTP mixed reply report (#3672), reply byte cap (#3671), wire AUTH trace redaction (#3668/#3657), EHLO AUTH case-insensitivity (#3667), AUTH 334 loop bound (#3665), bare/post-EHLO AUTH 503 (#3669), `parser.ts` `Object.hasOwn` (#3663), pipelined command & unread reply bounds (#3658).
  - `aa455969`: sticky-false `everyHopLocal` for `STATUS` across XCLIENT/PROXY (#3652), `STATUS` path traversal guard (#3640), cross-domain LMTP alias handling (`aliases#25`), `vpopmaild` line cap (#3671), `flat-file` `Object.hasOwn` (#3663), 16-byte CRAM-MD5 challenge (#3664), `MessageBody`/`Headers`/`Sieve` `\r\r\n` EOH (#3649), `smtp_proxy` mid-session drop test (#3650).
  - `10554166`: IPv6 zone IDs with `.`/`-` in legacy `Connection`, `outbound/mx`, `core/public-net` (#3660), legacy `Transaction` `\r\r\n` EOH (#3649), legacy `HookRunner` AUTH param redaction (#3657), `tarpit` pre-transaction test (#3641).
- Updated `packages/protocols/smtp/README.md`, `plugins/plugin-bundled/README.md`, `docs/wp0/changes.md`, and `docs/x-v3audit/{AUDIT.md,DECISIONS.md,STATUS.md,requests.md}`.

## Gaps
- None in scope.

## Re-run commands
```sh
npm run ci
node --test --test-force-exit packages/protocols/smtp/test/*.test.ts packages/protocols/wire/test/*.test.ts packages/services/outbound/test/transport.test.ts packages/services/outbound/test/mx.test.ts packages/services/deliver/test/lmtp*.test.ts plugins/plugin-bundled/test/*.test.ts packages/kernel/legacy/test/*.test.ts packages/kernel/haraka/test/units.test.ts packages/protocols/sieve/test/units.test.ts packages/services/auth/test/sasl.test.ts
```
