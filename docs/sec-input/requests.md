# sec-input requests to shared files

Made directly (each is small and needed for `npm run ci` to pass on this branch); the parent may move or re-shape them.

- Root `package.json`: devDependency `recheck@4.6.2` (MIT) for the ReDoS gate (`tools/redos/`,
  `test/tools/redos.test.ts`); `package-lock.json` and `licences.record.json` updated by `npm run licences:update`
  (recheck, recheck-jar, recheck-macos-arm64, synckit, @pkgr/core, @dual-bundle/import-meta-resolve: all MIT).
  On Linux CI npm installs `recheck-linux-x64` (MIT) instead of the macOS binary; its licence is allow-listed.
- `packages/protocols/imap/package.json`: dependency `re2js` (MIT, already in the workspace for Sieve).
- `packages/kernel/haraka` (s-server's): `http.ts`, `service.ts`, `create-server.ts`, `config.ts`, `dns.ts`, `smtp/body.ts`,
  `smtp/session.ts`, `smtp/handler.ts`, `smtp/headers.ts`: the shared choke points for body limits, connection caps,
  the message memory budget and DNS cancellation. Contract changes are rows in docs/wp0/changes.md.

## CHANGELOG lines (for the parent)

- fix(security): linear rewrites of 43 super-linear regexes; ReDoS gate
- fix(security): bound HTTP request bodies per mount (413)
- fix(security): connection caps per listener and per address
- fix(security): memory budget for SMTP message bodies
- fix(security): 8 KiB literal budget before authentication
- fix(security): linear iCalendar/vCard and DAV XML parsing
- fix(security): Autodiscover, IMAP LIST, MTA Hooks without backtracking
- fix(security): per-lookup DNS abort
- fix(security): outbound mx_address_limit, smtp max_recipients
- fix(security): pre-auth deadlines for POP3 and ManageSieve
