# sec-input requests to shared files

Made directly (each is small and needed for `npm run ci` to pass on this branch); the parent may move or re-shape them.

- Root `package.json`: devDependency `recheck@4.6.2` (MIT) for the ReDoS gate (`tools/redos/`,
  `test/tools/redos.test.ts`); `package-lock.json` and `licences.record.json` updated by `npm run licences:update`
  (recheck, recheck-jar, recheck-macos-arm64, synckit, @pkgr/core, @dual-bundle/import-meta-resolve: all MIT).
  On Linux CI npm installs `recheck-linux-x64` (MIT) instead of the macOS binary; its licence is allow-listed.
- `packages/imap/package.json`: dependency `re2js` (MIT, already in the workspace for Sieve).
- `packages/haraka` (s-server's): `http.ts`, `service.ts`, `create-server.ts`, `config.ts`, `dns.ts`, `smtp/body.ts`,
  `smtp/session.ts`, `smtp/handler.ts`, `smtp/headers.ts`: the shared choke points for body limits, connection caps,
  the message memory budget and DNS cancellation. Contract changes are rows in docs/wp0/changes.md.
