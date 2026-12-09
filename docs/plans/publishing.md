# Publishing Haraka v4 on npm

**Status:** plan. Nothing is published yet.

## Two packages users install

| Package          | Installs                                                                                                                                                                                        | For                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `haraka@4`       | The mail server: SMTP, the v3 plugin API, queue, outbound with DSNs, the built-in v3 plugins (`smtp_forward`, `lmtp`, `tls`, the `auth/*` plugins, …), and the native SPF/DKIM/ARC/DMARC checks | Everyone who uses Haraka today                           |
| `haraka-suite@4` | `haraka@4` plus the mailbox suite: store, local delivery, Sieve, IMAP, POP3, JMAP, CalDAV/CardDAV, ManageSieve, webmail, admin UI, onboarding (DNS, ACME, DKIM keys), MCP                       | A complete mail server, the equivalent of a git checkout |

`haraka@4` behaves as close to v3 as possible: an existing config directory and installed `haraka-plugin-*` packages work
unchanged. [`packages/kernel/haraka/v3-to-v4.md`](../../packages/kernel/haraka/v3-to-v4.md) lists every difference.

The native mail-authentication checks are opt-in: they run only when `config/plugins` names `spf`, `dkim`, `arc` or
`dmarc`, their code loads only then, and they skip relaying and authenticated sessions by default. An installed
`haraka-plugin-<name>` takes precedence over the built-in of that name.

`haraka-suite` starts at 4.0.0 and is released in lockstep with `haraka`, pinning its exact version
(`test/package-split.test.ts` checks both). It extends `haraka` through an extension seam; `haraka` imports nothing
from the suite, and the same test fails if a suite package becomes reachable from it.

Commands, as `test/npm-install.test.ts` installs the packed tarballs:

- `npm i -g haraka`: the `haraka` command, the MTA. A suite command (`auth`, `quickstart`, `store`, …) exits 2 with
  `install haraka-suite and run the haraka command`.
- `npm i -g haraka-suite`: the `haraka-suite` command, the whole server. Its `haraka` dependency is nested in it, and
  npm links no bin of a dependency in a global install.
- Both, in either order: `haraka` runs the suite too, because its bin hands over to a `haraka-suite` that Node resolves
  from it, here the global one beside it. Removing haraka-suite makes it the MTA again.
- In a project, `npm i haraka-suite` hoists `haraka`; `npx haraka` and `npx haraka-suite` both run the suite.
  `npx haraka-suite quickstart <domain>` needs no install.

Only `haraka` declares the `haraka` bin. A `haraka` bin in haraka-suite too fails `npm i -g haraka-suite` next to an
installed `haraka` with EEXIST and changes nothing; with `--force` it installs, but a later `npm rm -g haraka` deletes
the link both packages declared.

## Libraries

The parts are published as `@haraka/*` packages (`@haraka/core`, `@haraka/smtp`, `@haraka/sasl`, `@haraka/sieve`,
`@haraka/imap`, `@haraka/store`, `@haraka/testing`, `@haraka/v3-test-fixtures`, …), so a project can depend on one piece
without the server. `haraka` depends on `@haraka/core`, `smtp`, `wire`, `queue`, `outbound`, `legacy`, `message-index`
(the MIME parser), `sasl` (the SASL engine the v3 `auth/*` plugins use, split from `@haraka/auth`), `plugin-bundled`,
`mailauth`, `rspamd`, `clamav`, `ban`, `external`, `queue-sqlite` with `blob-fs` (`queue.ini store = sqlite`), and
`queue-postgres` with `blob-s3` and `shaping-cluster` with `redis` (`store = postgres`, `[shaping] backend = postgres` or
`redis`); every other
package is the suite's. `@haraka/v3-test-fixtures` is the `haraka-test-fixtures` API on the v4 compat layer; a v3
plugin's suite installs it under that name as an npm alias. All share one version number with `haraka`. v4 uses the
existing `@haraka/*` 2.x libraries (`@haraka/results`, `@haraka/notes`, `@haraka/net-utils`, …) and publishes none of
their names. None of the new names is taken on npm.

## Packaging

- Published as compiled JavaScript with `.d.ts` types; Node does not strip types inside `node_modules`.
- ESM, Node ≥ 24.22, MIT, with dependencies limited to MIT-compatible licences (checked in CI).
- Released from a manual GitHub workflow: full CI, a smoke test of the packed tarballs (`haraka` with a v3-style config
  directory and an npm plugin; `haraka-suite` through quickstart), then publish with provenance through npm trusted
  publishing (no stored token).
- Prereleases go to the `next` dist-tag. `latest` stays on v3 until we agree v4 replaces it.

## Requests

- Publish rights for v4 releases on the `haraka` package and in the `@haraka` npm org.
- Agreement on the new `@haraka/*` names (`@haraka/sasl` is new with the split), and on when `latest` moves to v4.

## Before the first release

- [x] Separate the suite from the `haraka` package: the store, local delivery, IMAP and DAV wiring and the suite's CLI
  commands live in `haraka-suite` (`packages/kernel/suite`), which registers them.
- [x] Check v3 parity for internal servers: the native `spf` skips private client IPs, as v3 did; DMARC then judges
  their mail on DKIM alone.
- [x] Install the packed tarballs (built `dist/`) globally and in a project, and run `haraka` / `haraka-suite`
  through quickstart (`test/npm-install.test.ts`).
- [ ] Smoke-test the packed `haraka` with a v3 config dir and an npm plugin.
- [ ] Package metadata (`files`, `repository`, `engines`, READMEs) and a release-ready CHANGELOG. The packed webmail
  and admin UI lack their built apps (`ui-dist/`), so they answer 503.

Related: [bulk outbound plan](bulk-outbound.md), [routing lanes](../reference/routing-lanes.md).
