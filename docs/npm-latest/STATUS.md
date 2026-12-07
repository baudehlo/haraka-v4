# npm-latest STATUS

Branch `npm-latest`. v4 uses the haraka npm modules on their 2.x `@haraka/*` line instead of its own copies.
Audit: `docs/npm-audit/AUDIT.md` on branch `npm-audit`.

## Done

- v4's config package is `@haraka/settings` (N36); npm `@haraka/config` is upstream haraka-config 2.x.
- Native code: `@haraka/testing` and production share `@haraka/results` (core keeps only `bindResults`); v3
  `remote.is_private`/`is_local` from `@haraka/net-utils`; onboard groups ACME names with `@haraka/tld`; five
  server-side email regexes (settings `email`, JMAP submission, MTA Hooks, MCP, iCalendar mailto) use
  `@haraka/email-address`; RFC 5322 dates from `@haraka/utils` `date_to_str` (no `GMT`); one CIDR list and
  IPv4-mapped helper (`addressList`, `inAddressList`, `unmapIpv4` in `@haraka/core/public-net`).
- Legacy: every v3 library moved to 2.x (config, constants, dsn, email-message, message-stream, net-utils, notes,
  results, tld, utils), with v3 signatures restored in `packages/kernel/legacy/src/v3-modules.ts` (N37). None stayed
  on 1.x. `haraka` no longer depends on `haraka-config`.

## Checks

- `npm run ci` green. Differential harness (docs/x-parity/harness) against v3.4.2: 45 of 49 npm plugins answer with
  v3's codes; the 4 others are the crash-policy cases parity.md lists (dcc now matched). results.json was left as
  committed.

## Not adapted

- net-utils `HostPool#probe_dead_host` returns a promise; utils `to_object` throws a `TypeError`; message-stream
  `ChunkEmitter.end()` takes no callback; dsn refuses reply codes over three digits (v3-to-v4.md lists them).
- Kept v4's own: outbound `isLocalAddress` (net-utils' local/private split differs: link-local is private there),
  Sieve's redirect address check, the browser email regexes (webmail, admin UI), JMAP's offset-keeping date.
- `packages/protocols/jmap/test/sharing-api.test.ts:201` failed once under full CI load (notification order within
  one millisecond); it passes alone and in the next CI run.
