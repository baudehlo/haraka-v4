# Haraka v4 and the haraka-\* npm modules

> **Status (2026-12-08).** Decided since this audit:
>
> - **N36:** v4's config package was renamed `@haraka/settings`. [haraka/haraka-config#104](https://github.com/haraka/haraka-config/pull/104)
>   merged and `@haraka/config` 2.1.0 ships `@haraka/config/schema`, which is to replace `@haraka/settings`.
> - **N37:** v3 plugins get the 2.x `@haraka/*` line (config, net-utils and the rest) through adapters in
>   `packages/kernel/legacy/src/v3-modules.ts`. The rows below that say legacy keeps the 1.x line are superseded.
>
> Still open: core's duplicate results store and `@haraka/testing` using it; replacing onboard's registrable-domain
> guess with haraka-tld; consolidating v4's IP helpers; the upstream asks (net-utils 1.11.4 CJS backport of #119,
> haraka-tld synchronous load).

Audit of `main` at `703b0053` (2026-12-07). Evidence is `file:line` in this repo. Coverage figures are
lines/branches/functions from `coverage/lcov.info` of 2026-12-06 12:40 (27 commits behind `main`). Upstream state is
from GitHub `main` and the npm registry on 2026-12-07. Every module is MIT; so are their own dependencies (`yaml` is
ISC, `ipaddr.js`, `libmime`, `libqp`, `iconv-lite`, `tldts` MIT; `licences.record.json`).

Effort: XS < 2 h, S ≤ 1 day, M ≤ 1 week.

## Summary

| Module                | v4 duplicate                                                                                                              | Recommendation                                                                                                                                                                                                                    | Effort                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| haraka-config         | `@haraka/config` (packages/kernel/config, 1300 LOC, 100%)                                                                 | Keep v4's own (typed schemas, snapshots, refs). Legacy keeps haraka-config 1.x for v3 plugins. Upstream 2 fixes, then delete most of `config-memo.ts`. Resolve the `@haraka/config` name collision.                               | upstream S; rename decision |
| haraka-results        | `core/src/runtime/results.ts` (117 LOC), used only by tests and `@haraka/testing`                                         | Use npm as-is (production already does). Make `@haraka/testing` use the production store; delete or align core's copy.                                                                                                            | S                           |
| haraka-notes          | none (`createNotes` wraps it)                                                                                             | Use npm as-is                                                                                                                                                                                                                     | —                           |
| haraka-net-utils      | IPv4-mapped unmapping ×7, CIDR→BlockList ×5, private/local classifiers ×3, PROXY parser, MX resolver, line splitters ×2   | Keep v4's own (async, injectable DNS, node:net BlockList, PROXY v2). Legacy keeps 1.x. Bump lock to 1.11.3; ask for a 1.11.4 CJS backport of #119. Derive v3 `is_private`/`is_local` from net-utils, and consolidate v4's copies. | XS bump; upstream XS; v4 S  |
| haraka-utils          | trivial overlaps (`parseParams`, RFC 5322 date ×3)                                                                        | Use npm as-is, for legacy only                                                                                                                                                                                                    | —                           |
| haraka-constants      | none (v4 native verdicts are Decisions)                                                                                   | Use npm as-is                                                                                                                                                                                                                     | —                           |
| haraka-dsn            | none: `outbound/src/dsn.ts` builds RFC 3464 reports and `smtp/src/dsn.ts` parses RFC 3461 params. haraka-dsn has neither. | Use npm as-is, for legacy only                                                                                                                                                                                                    | —                           |
| haraka-tld            | `onboard/src/acme/manager.ts:92` (last-two-labels guess); `tldts` second PSL via mailauth                                 | Use npm: replace the onboard guess. Upstream a synchronous load (removes the `tldReady` race).                                                                                                                                    | XS + upstream S             |
| haraka-message-stream | `smtp/body.ts` + `spool.ts` (661 LOC, 100/99/100) + `LegacyMessageStream` (compat.ts:115)                                 | Keep v4's own (byte-preserving, process memory budget, MIME index while receiving). Not a direct dependency (comes through haraka-email-message).                                                                                 | —                           |
| haraka-email-message  | `smtp/headers.ts` (183) and `LegacyHeader`; message-index MIME parser (~1100 LOC, 100%)                                   | Keep both: npm `Body` is still needed for v3 `parse_body` parity; v4's own parser serves IMAP/JMAP/Sieve.                                                                                                                         | —                           |
| @haraka/email-address | `message-index/src/address.ts` (271, 100%) for IMAP ENVELOPE; 5 ad-hoc email regexes                                      | Use npm as-is for envelopes (already done). Keep message-index's parser (needs Dovecot placeholders and never-fail recovery). Swap the server-side regexes for email-address.                                                     | S                           |
| address-rfc2821/2822  | `legacy/src/address.ts` (30) emulates the rfc2821 shape                                                                   | Not installed; nothing to remove                                                                                                                                                                                                  | —                           |

## Cross-cutting findings

1. **Upstream published ESM majors under new names.** Between 2026-12-02 and 12-06 every module was published as
   `@haraka/<name>` (config 2.0.1, results 3.0.1, notes 2.0.1, net-utils 2.1.1, utils 3.0.1, constants 2.0.0,
   dsn 2.1.0, tld 2.0.1, message-stream 3.0.1, email-message 2.0.1): ESM, Node ≥ 24, `.d.ts` generated from JSDoc, and
   an `export { X as 'module.exports' }` so CJS `require()` still works. The "no ESM/TS types" gap is closed upstream.
   v4 installs the last CJS majors under the old names.
2. **v4 cannot move the legacy layer to the new majors.** v3 plugins depend on the 1.x APIs, and the majors break
   them: config `getDir` became promise-only, net-utils `get_mx`, `get_ips_by_host` and `get_public_ip` dropped
   callbacks, message-stream `get_data`/`add_line_end` return promises, and utils `FsyncWriteStream.close` is
   promise-only. `requireBare` (legacy/src/plugin.ts:49) hands v3 plugins legacy's own `haraka-*` copies, so those must
   stay the 1.x names. Fixes for the v3 track therefore need CJS backports upstream.
3. **`@haraka/config` names two different packages.** The v4 workspace package `packages/kernel/config` is
   `@haraka/config` (private, 4.0.0-dev.0); the registry `@haraka/config` is upstream haraka-config 2.0.1.
   `@haraka/net-utils`, `@haraka/results` and `@haraka/email-message` depend on `@haraka/config ^2.0.1`. Adopting any
   of them puts two different `@haraka/config`s in one tree, and v4 cannot publish its config package under that name.
   Decide a name before the publish split (N20).
4. **haraka-net-utils#119 is fixed only in the ESM major.** It shipped in `@haraka/net-utils` 2.1.1; the CJS line
   stops at 1.11.3 (2026-12-01) without it. v4 ported it by hand (483eaf9f: `legacy/src/connection.ts:229-239`,
   `testing/src/fixtures/line_socket.ts:23`). The v3 bundled `legacy/plugins/auth/auth_proxy.js:77` still uses
   `net_utils.add_line_processor` from the installed 1.11.0 and keeps the bug. The lock also misses 1.11.1–1.11.3
   (#111 bare IPv6 endpoint, #115 link-local/ULA are private, #116 `is_local_host` with IPv4-mapped).
5. **Production and the test kit use different result stores.** Production SMTP sessions and transactions hold
   haraka-results (`haraka/src/smtp/state.ts:191`, `:279`, decision S6), and native plugins reach it through
   `bindResults` (`core/src/kernel/context.ts:203`). `@haraka/testing` gives native plugins core's re-implementation
   instead (`testing/src/native.ts:128`, `:152`). They differ: core drops `hide`/`order` (`runtime/results.ts:7`,
   `:54`), `has()` accepts only string/RegExp (`:82`; haraka-results 2.4 also matches booleans and numbers), and core
   has no `results.ini`/`redis_publish`. A native plugin can pass its tests and behave differently in production.
6. **The v3 `remote.is_private`/`is_local` flags drift from v3.** v3 sets them with `net_utils.is_local_ip` and
   `is_private_ip` (v3.4.2 `connection.js:267-276`). v4 uses its own regexes (`haraka/src/smtp/state.ts:63-72`).
   Checked with haraka-net-utils 1.11.0: v4 differs for 192.0.2/24, 198.51.100/24 and 203.0.113/24 (v3 private, v4
   not), `0.0.0.0`, `::` and `0:0:0:0:0:0:0:1` (v3 local, v4 neither), fe90::–febf:: (v3 private, v4 not; v4 checks
   only `fe80:`), and `::ffff:127.0.0.1` (v4 local, v3 1.11.0 not).
7. **v4 duplicates itself more than it duplicates npm.** Each item below has one natural home:
   - IPv4-mapped unmapping, seven regexes of four strictnesses: `wire/src/socket-driver.ts:48` (case-sensitive),
     `legacy/src/connection.ts:17`, `haraka/src/client-address.ts:11`, `outbound/src/mx.ts:136`,
     `external/src/milter/protocol.ts:238`, `external/src/mtahooks/filter.ts:27`, `auth/src/web/web-auth.ts:73`.
     Only `core/src/public-net.ts:84` and `ban/src/address.ts:36` handle the hex form `::ffff:7f00:1`.
   - CIDR list → `net.BlockList`: `core/src/public-net.ts:54` (`addressList`), `wire/src/socket-driver.ts:108`,
     `haraka/src/client-address.ts:30`, `external/src/mtahooks/filter.ts:19-27` (one BlockList per check), plus the
     byte-level `ban/src/address.ts` and the validator `config/src/compile.ts:66`.
   - Local/private classification: `haraka/src/smtp/state.ts:63`, `outbound/src/mx.ts:133` (`isLocalAddress`),
     `core/src/public-net.ts:92` (`isPublicAddress`).
   - RFC 5322 date: `haraka/src/smtp/session.ts:152`, `outbound/src/dsn.ts:41`, `jmap/src/mail/compose.ts:58`.
     `dav/src/scheduling/scheduler.ts:112` and `haraka/src/cli-runner.ts:152` write `GMT`, an obsolete zone
     (RFC 5322 §4.3).
   - Header field splitting: `haraka/src/smtp/headers.ts` and `message-index/src/header.ts:22`.
   - RFC 5322 address parsing: `@haraka/email-address` (`smtp/sender-check.ts:59`) and
     `message-index/src/address.ts:269` (Sieve, IMAP). The two can disagree on one `From:`.

## Dead and test-only dependencies

| Package           | Dependency                                              | Status                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haraka`          | `haraka-config`                                         | **Dead.** Never imported by `packages/kernel/haraka` (src or test); `@haraka/legacy` brings it. Remove.                                                                                                                                                                                                                    |
| `haraka`          | `haraka-constants`, `haraka-notes`, `haraka-results`    | Used in `src/smtp/state.ts:29-31`, `session.ts:38`, `replies.ts:3`, `legacy/hooks.ts:14`, `legacy/plugins.ts:14`.                                                                                                                                                                                                          |
| `@haraka/testing` | `haraka-constants`, `haraka-results`                    | Used in `src/fixtures/index.ts:4-5` and `assertions.ts:4`.                                                                                                                                                                                                                                                                 |
| `@haraka/legacy`  | `haraka-tld`, `haraka-dsn`                              | Used only by the bundled v3 plugins (`plugins/auth/auth_base.js:9`, `plugins/xclient.js:7`) and by `requireBare` for third-party v3 plugins. Runtime, keep.                                                                                                                                                                |
| `@haraka/legacy`  | `haraka-utils`, `haraka-net-utils`                      | `src/connection.ts:7`, `src/hmail.ts:4`, and the bundled plugins. Keep.                                                                                                                                                                                                                                                    |
| (transitive)      | `haraka-message-stream`                                 | Not a direct dependency; haraka-email-message 1.4.5 depends on it. It is instantiated by every SMTP transaction (`legacy/src/transaction.ts:60`), then replaced by `LegacyMessageStream` (`haraka/src/legacy/compat.ts:244`). It does real work only in the standalone legacy `Transaction` (tests, haraka-test-fixtures). |
| —                 | `address-rfc2821`, `address-rfc2822`, `haraka-plugin-*` | Not installed in v4. `bench/v3/node_modules` holds the pinned v3.4.2 and its plugins; that tree is not part of v4.                                                                                                                                                                                                         |

Each SMTP transaction also builds a haraka-email-message `Header` and discards it (`legacy/src/transaction.ts:59`,
replaced at `compat.ts:243`). This is cheap, but a `Transaction` constructor that takes the header and the stream
would avoid it.

---

## haraka-config 1.8.0

**Does:** reads ini/json/yaml/flat/list/value/binary files from `config/`, hot-reloads with a debounced watcher, and
coerces `booleans`. It is a process-wide singleton.

**v4 duplicate:** `@haraka/config`, `packages/kernel/config/src/*.ts`, 1300 LOC, 100/100/100 (on the 100% list).
Only the file formats overlap: `formats.ts:22` `parseIni` (the haraka-config ini dialect plus `[policy]` rules) and
`:72` `parseList`, about 80 LOC, against `haraka-config/lib/readers/ini.js` (163) and `flat.js` (42). Its watcher
(`loader.ts`) does the same job as `lib/watch.js`.

**v4 needs that the module lacks:** a typed schema DSL with coercion and bounds (`compile.ts`), immutable validated
snapshots with `kept-old`/`restart-required` reload results (`snapshot.ts`), `${env:}`/`${file:}` references
(`refs.ts`, `resolve.ts`), env overrides, JSON Schema export, and library mode (no directory). Upstream 2.0 added ESM
and types, none of these.

**Workarounds v4 carries for the npm copy:**

- `legacy/src/config-memo.ts` (141 LOC, 100/99/100) memoizes reads. haraka-config re-stats a missing file on every
  `get()`, and haraka-results reads `results.ini` per transaction (docs/p-perf DECISIONS P9: −21 to −25 % CPU/msg).
- `stopLegacyConfigWatchers`: the debounce timer is not unref'd, so tests and `server.close()` lingered ~5 s
  (docs/x-leaks L2). Upstream `main` still has the ref'd `setTimeout` in `debounce()` (`lib/watch.js`).

**Upstream:** (a) `unref()` the sedation timer: 1 line plus a test, XS. (b) Cache a missing file's state until its
watcher sees it appear: S. Both must also land as a 1.8.x CJS release, because legacy pins 1.x for v3 plugins. Then v4
can delete `stopLegacyConfigWatchers` and most of `config-memo.ts`. The path-escape checks there (sec-deep-r3 R3-7)
must move upstream with (b) or stay.

**Risk of switching v4 to npm:** high. Every v4 service declares a schema; haraka-config has none.

**Recommendation:** keep v4's own. Keep haraka-config 1.x in `@haraka/legacy` only. Remove it from `haraka`'s
dependencies. Upstream (a) and (b). Rename v4's package or agree on the name before publishing (finding 3).

## haraka-results 2.4.0

**Does:** the per-connection/transaction results store (`add`, `incr`, `push`, `has`, `get`, `collate`), with
`results.ini` `hide`/`order` and optional redis publish.

**v4 use:** production stores are haraka-results (`haraka/src/smtp/state.ts:31`, `:191`, `:279`;
`legacy/src/connection.ts:86`, `:202`). Native plugins see the same store through `bindResults`.

**v4 duplicate:** `core/src/runtime/results.ts`, 117 LOC, 100/100/100. It is used by core's own tests
(`core/test/support.ts:71`) and by `@haraka/testing`'s native kit (`testing/src/native.ts:128`, `:152`), not in
production. Differences: finding 5.

**v4 needs that the module lacks:** core has no dependencies, so it cannot import haraka-results. Nothing else.

**Upstream:** nothing needed. 3.0.1 also fixed `push()`/`incr()`/`has()` edge cases; backport them to 2.x if v3
plugins need them.

**Risk:** low. Production already uses npm.

**Recommendation:** use npm as-is. Give `@haraka/testing`'s native kit the production store (haraka-results over a
minimal connection), or test core's store against haraka-results' behaviour. Then decide whether core keeps its copy
for its own tests only.

## haraka-notes 1.1.3

**Does:** a plain object with dotted-path `get`/`set` and prototype-pollution guards.

**v4 use:** `haraka/src/smtp/state.ts:154`, `legacy/src/state.ts:62`, `:110`, `legacy/src/hmail.ts:38`.
`core/src/runtime/notes.ts:48` `createNotes` (50 LOC, 100%) is a typed, scope-checked view over that same object.
It is not a duplicate.

**Recommendation:** use npm as-is. `@haraka/notes` 2 adds types, but the ambient declaration
(`legacy/src/types/haraka.d.ts:42`) is 7 lines.

## haraka-net-utils 1.11.0 (latest CJS 1.11.3)

**Does:** IP helpers (`is_private_ip`, `is_local_ip`, `ip_in_list` with ipaddr.js CIDR, `normalize_ip`,
`ipv6_reverse`), `get_mx`/`resolve_mx_hosts`, `HarakaMx`, `Endpoint`, `HostPool`, `LineSocket`/`add_line_processor`,
PROXY v1 `parse_proxy_line`, `get_public_ip` (STUN). `exports.config = require('haraka-config')` ties it to the
config singleton.

**v4 use:** `legacy/src/hmail.ts:106` (`HarakaMx` for v3 `get_mx` answers), and the bundled v3 plugins
(`auth_bridge.js`, `auth_proxy.js`, `smtp_forward.js`, `smtp_proxy.js`, `tls.js`).

**v4 duplicates:**

| v4 code                                                                                          | LOC       | Cov L/B/F   | npm counterpart                                        |
| ------------------------------------------------------------------------------------------------ | --------- | ----------- | ------------------------------------------------------ |
| `core/src/public-net.ts` (`addressList`, `isPublicAddress`, SSRF lookup)                         | 210       | 100/100/94  | `is_private_ip` covers far fewer blocks; no SSRF guard |
| `protocols/wire/src/socket-driver.ts:48` `normaliseIp`, `:108` `cidrMatcher`, `:94` `addressKey` | (in 1169) | 100/98/96   | `normalize_ip`, `ip_in_list`                           |
| `protocols/wire/src/proxy.ts` (PROXY v1 and v2)                                                  | 158       | 100/100/100 | `parse_proxy_line` (v1 only)                           |
| `haraka/src/client-address.ts` (trusted proxies, RFC 7239)                                       | 110       | 100/96/100  | `ip_in_list`                                           |
| `haraka/src/smtp/state.ts:63-72` (v3 `is_private`/`is_local`)                                    | 10        | 100/96/96   | `is_private_ip`, `is_local_ip` (finding 6)             |
| `services/outbound/src/mx.ts` (`resolveMx`, `resolveHost`, `isLocalAddress`)                     | 140       | 100/99/100  | `get_mx`, `resolve_mx_hosts`                           |
| `plugins/ban/src/address.ts` (byte-level CIDR, /64 keys)                                         | 94        | 100/100/100 | `ip_in_list`                                           |
| `services/onboard/src/doctor.ts:84` `reverseName`                                                | 8         | 100         | `ipv6_reverse`                                         |
| `testing/src/fixtures/line_socket.ts`; `storage/notify/src/link.ts:65` `lineSplitter`            | 58; 99    | 100         | `add_line_processor`                                   |

**v4 needs that the module lacks:** a DNS resolver seam with cancellation and an NXDOMAIN/temporary distinction (v3
#3516: a Null MX crashed `get_mx`); RFC 7505 null MX as 556 5.1.10; IANA special-purpose blocks and NAT64 for SSRF;
PROXY v2; node:net `BlockList` (no ipaddr.js); no config singleton. Upstream 2.1 added `getDnsResolver`, but it is
still one module-level resolver built from `net-utils.ini`, not a seam.

**Upstream:** a 1.11.4 that cherry-picks #119 (StringDecoder in `line_socket.js`): XS. Nothing else v4 needs belongs
in a v3-shaped utility module.

**Risk of switching v4 to npm:** high (DNS semantics, SSRF, PROXY v2) for little gain.

**Recommendation:** keep v4's own. In legacy: bump the lock to 1.11.3, then 1.11.4. Compute the compat
`is_private`/`is_local` with net-utils, which legacy already ships, or record the drift as a decision. Inside v4, make
`core/src/public-net.ts` the one home for unmapping and CIDR lists; wire already depends on core. Effort S.

## haraka-utils 2.3.0

**Does:** v3 grab-bag: `uuid`, `rfc1869.parse`, `date_to_str`, `sanitize`, `auth_results_value`, base64,
`TimerQueue`, `FsyncWriteStream`, file and array helpers.

**v4 use:** `legacy/src/connection.ts:81` (`uuid`), `:87` (`getVersion`), and the bundled plugins (`block_me.js`,
`auth_base.js`, `auth_proxy.js`, `xclient.js`).

**v4 overlaps:** `smtp/src/parser.ts:72` `parseParams` (RFC 1869, about 15 LOC; returns a `CommandError` instead of
throwing; part of the 100% SMTP engine); `core/src/line-safe.ts` asserts where `sanitize` replaces; the RFC 5322 date
copies (finding 7). None is a reason to import haraka-utils into v4 native code.

**Recommendation:** use npm as-is, for legacy only.

## haraka-constants 1.0.8

**Does:** numeric hook return codes (`cont` 900 … `ok` 906), `translate`, `import`, connection states.

**v4 use:** legacy and the compat layer (`legacy/src/{plugin,runner,bridge,connection}.ts`,
`haraka/src/smtp/{state,session,replies}.ts`, `haraka/src/legacy/{hooks,plugins}.ts`). v4 native plugins return
`Decision` objects; no numeric copy exists. `legacy/src/outbound.ts:33-38` hard-codes 906/903 instead of
`constants.ok`/`denysoft`.

**Recommendation:** use npm as-is. Types come from `legacy/src/types/haraka.d.ts:2` (32 lines). `@haraka/constants` 2
ships them, but a second copy only to drop 32 lines is not worth it.

## haraka-dsn 1.2.1

**Does:** RFC 3463 enhanced-status reply objects (`DSN.no_such_user()` …) with a code→text table.

**v4 use:** the bundled `xclient.js:7`, and v3 plugins through `requireBare`. `haraka/src/smtp/replies.ts:30-37`
duck-types DSN objects a v3 plugin passes to `next()`.

**v4 duplicate:** none. `outbound/src/dsn.ts` (134 LOC, 100/98/100) builds RFC 3464 `multipart/report` messages, and
`smtp/src/dsn.ts` (73 LOC, 100%) parses RFC 3461 `NOTIFY`/`ORCPT`/`RET`/`ENVID`. haraka-dsn does neither; in v3 that
code lives in Haraka core's outbound. v4 native replies pass the enhanced code inline (`reject(550, '5.1.1', …)`).

**Recommendation:** use npm as-is, for legacy only. `@haraka/dsn` 2.1 adds X.6.7–10 and X.7.28–30; v3 plugins on 1.x
do not need them.

## haraka-tld 1.3.7

**Does:** PSL and TLD lists shipped in `etc/`, `get_organizational_domain`, `is_public_suffix`, `split_hostname`.
It loads asynchronously; lookups return null until `ready` resolves.

**v4 use:** `plugins/plugin-bundled/src/flat-file.ts:45` (`constrain_sender`), awaiting `tldReady` (`:99`,
`vpopmaild.ts:145`, decision P25: before it, every lookup was null and the check passed everything); bundled
`auth_base.js:258`.

**v4 duplicate:** `services/onboard/src/acme/manager.ts:91-92` groups certificate names by their last two labels.
Its own test notes that `co.uk` groups wrongly (`onboard/test/acme-manager.test.ts:302`). mailauth uses `tldts` (MIT) for the DMARC
organizational domain (`mailauth/dist/esm/tools.js:947`), a second PSL snapshot. `constrain_sender` and DMARC can therefore disagree on an organizational
domain.

**Upstream:** load the bundled lists synchronously at import (they are local files), so lookups never return null:
S. Then the `tldReady` plumbing goes.

**Recommendation:** use npm. Replace `domainOf` in onboard with `get_organizational_domain` (XS; onboard gains a
haraka-tld dependency, which is already in the tree). Upstream the synchronous load.

## haraka-message-stream 2.0.10 (transitive)

**Does:** v3's line-oriented message store: `add_line`, spool to disk past `spool_after`, `pipe()`/`get_data()` with
dot-stuffing, line-ending, clamd and skip-header options.

**v4 duplicate:** `haraka/src/smtp/body.ts` (469 LOC, 100/99/100) and `spool.ts` (192, 100%), plus the v3 reader API
`LegacyMessageStream` (`haraka/src/legacy/compat.ts:115`, part of 246 LOC at 100/97/97).

**v4 needs that the module lacks:** byte-preserving chunks without line splitting; a process-wide memory budget
(`BodyBudget`, body.ts); headers parsed once and edited in a live list; a MIME index built while receiving
(`messageIndexer`); async iteration with `Cancellable`. 3.0 added promises, not these.

**Risk of switching:** high. The SMTP DATA path and spooling would change.

**Recommendation:** keep v4's own. Nothing to remove: it arrives through haraka-email-message.

## haraka-email-message 1.4.5

**Does:** `Header` (parse, fold, decode), `Body` (MIME tree, charset conversion via iconv-lite/libmime, banners,
filters, attachment streams), and re-exports haraka-message-stream.

**v4 use:** `legacy/src/transaction.ts:58-66`. In production, `Body` serves v3 plugins that set `parse_body`
(`haraka/src/smtp/state.ts:297-320`), with v3's attachment hooks and body filters. `Header` and the stream are
replaced by views (`compat.ts:243-244`).

**v4 duplicates:**

- `haraka/src/smtp/headers.ts` (183 LOC, 100/98/100): a live, raw-preserving header list; non-UTF-8 fields keep their
  bytes so DKIM signatures survive. `LegacyHeader` (`compat.ts:31`) exposes v3's `Header` API over it.
- message-index parser: `parser.ts` 343, `params.ts` 184 (RFC 2231), `transfer.ts` 119, `header.ts` 73, `mime.ts` 67,
  `encoded-word.ts` 53 (RFC 2047), `charset.ts` 39; all 100%. It records byte ranges for IMAP `BODYSTRUCTURE` and
  partial `FETCH`, enforces depth/part limits, and works on `Uint8Array`. `decodeWords` is the one RFC 2047 decoder
  in v4, shared by Sieve, JMAP and the compat layer.

**Risk of switching:** high in both directions. npm `Body` decodes and rewrites. IMAP needs offsets into the stored
bytes.

**Recommendation:** keep both. npm stays for v3 `parse_body` parity, v4's parser for native protocols.

## @haraka/email-address 3.1.7

**Does:** RFC 5321 envelope and RFC 5322 header address parsing (`Address`, `parseFrom`, `parseSender`, groups),
ESM with CJS build and `index.d.ts`.

**v4 use:** envelopes in `haraka/src/smtp/session.ts:141`, `outbound/src/address.ts:5`,
`haraka/src/legacy/outbound.ts:11`, `external/src/{policy,mtahooks,milter}`; headers in
`haraka/src/smtp/sender-check.ts:59-60`. The SMTP engine only splits the path (`smtp/src/parser.ts`), then
email-address parses it.

**v4 duplicates:**

- `message-index/src/address.ts` (271 LOC, 100%): RFC 5322 address lists for IMAP ENVELOPE and Sieve. It never fails
  and emits Dovecot's `MISSING_MAILBOX`/`MISSING_DOMAIN`/`SYNTAX_ERROR` placeholders and nil group markers; IMAP
  clients expect them. email-address throws on bad input.
- Ad-hoc email regexes: `config/src/compile.ts:114` (`email` field type), `jmap/src/mail/submission.ts:83`,
  `external/src/mtahooks/validate.ts:149`, and browser code (`webmail/src/compose.ts:52`,
  `admin-ui/src/validate.ts:16`).
- `legacy/src/address.ts` (30 LOC, 100%): `LegacyAddress`, the address-rfc2821 shape (`address()` as a method) for
  old v3 plugins.

**Adjacent:** envelope sites cast `new EmailAddress(...) as unknown as Address` (`session.ts:141`,
`external/src/milter/modify.ts:26`, `external/src/policy/plugin.ts:95`, `haraka/src/legacy/outbound.ts:11`). `outbound/src/address.ts:5` `envelopeAddress` is the typed adapter the others
could share.

**Upstream:** nothing v4 needs. A "recover, never throw" mode with IMAP placeholders is IMAP-specific.

**Recommendation:** use npm as-is. Keep message-index's parser. Replace the server-side regexes (config `email`,
JMAP submission envelope, mtahooks) with email-address (S); the browser ones may stay.
