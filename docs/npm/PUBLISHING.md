# Publishing Haraka v4 on npm

**Status:** proposal (2026-12-07). Nothing is published yet.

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

`haraka-suite` starts at 4.0.0 and is released in lockstep with `haraka`, pinning its exact version.

## Libraries

The parts are published as `@haraka/*` packages (`@haraka/core`, `@haraka/smtp`, `@haraka/sieve`, `@haraka/imap`,
`@haraka/store`, `@haraka/testing`, …), so a project can depend on one piece without the server. All share one version
number with `haraka`. v4 uses the existing `@haraka/*` 2.x libraries (`@haraka/results`, `@haraka/notes`,
`@haraka/net-utils`, …) and publishes none of their names. None of the new names is taken on npm.

## Packaging

- Published as compiled JavaScript with `.d.ts` types; Node does not strip types inside `node_modules`.
- ESM, Node ≥ 24.22, MIT, with dependencies limited to MIT-compatible licences (checked in CI).
- Released from a manual GitHub workflow: full CI, a smoke test of the packed tarballs (`haraka` with a v3-style config
  directory and an npm plugin; `haraka-suite` through quickstart), then publish with provenance through npm trusted
  publishing (no stored token).
- Prereleases go to the `next` dist-tag. `latest` stays on v3 until we agree v4 replaces it.

## Requests

- Publish rights for v4 releases on the `haraka` package and in the `@haraka` npm org.
- Agreement on the new `@haraka/*` names, and on when `latest` moves to v4.
- `@haraka/settings` (v4's typed config loader) is meant to be replaced by `@haraka/config/schema` once
  [haraka/haraka-config#104](https://github.com/haraka/haraka-config/pull/104) lands, so v4 adds no config package of
  its own.

## Before the first release

- Separate the suite from the `haraka` package: today `packages/kernel/haraka` imports the store, local delivery, IMAP
  and DAV wiring directly; that moves into `haraka-suite`, which registers its services and CLI commands.
- Check v3 parity for internal servers: v3's `spf` skipped private client IPs.
- Package metadata (`files`, `repository`, `engines`, READMEs) and a release-ready CHANGELOG.

Related: [bulk outbound plan](../bulk-outbound/PLAN.md), [recipient lanes (haraka/Haraka#3706)](../routing/LANES.md).
