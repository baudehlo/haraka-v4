# Overnight Polish Report (2026-12-03): UI Craft, Systemic Security & Clean Performance

Three iterative multi-wave tracks completed on `main` (local commits only, nothing pushed, clean working tree, **no `--test-force-exit`** in CI).

---

## 1. UI Craft & UX Overhaul (Webmail + Admin UI)

**Commits:** `bd88bfc9` (`ui-admin`), `ebf506a8` (`ui-webmail`), `bbb87e0b` (`ui-polish-r2`)
**Docs:** `docs/ui-admin/`, `docs/ui-webmail/`, `docs/ui-polish-r2/`

### What was clunky (from live Playwright DOM/computed-style audits)
- Mail view alone had **10 different button heights (`19–51 px`)** and **6 border styles**, fractional `em`-multiplied headings (`18.2 px`, `16.38 px`, `19.6 px`), flat gray HTML box buttons everywhere, bright-hue `.avatar` circles dropping to **2.72:1 contrast**, and 26 duplicate CSS selectors.
- Admin UI had an iconless, ungrouped plain-link sidebar, no theme switcher, flat gray box buttons, a raw `<dl>` Dashboard (showing `"Messages out: not exported yet"`), bare back links on detail pages, and muted badges/active links at 4.13–4.37:1 contrast.

### What shipped
- **Shared Haraka v4 Design System** across both Webmail and Admin UI (`light-dark()` tokens, `#f5f6f8`/`#ffffff`/`#14171f`/`#2563eb` light, `#0c0e12`/`#14171e`/`#f1f5f9`/`#60a5fa` dark, `--accent-ink`, hairline dividers, soft layered shadows, `120 ms` cubic-bezier motion respecting `prefers-reduced-motion`, strict `28 / 32 / 36 px` control scale, integer type scale `11/12/13/14/16/18/22 px`, `tabular-nums`, **0 `!important`**, **0 `brightness()` hacks**, **0 duplicate CSS selectors**).
- **Webmail:** borderless ghost toolbars, refreshed Login with brand mark & 36 px controls, inset rounded list highlights + zero-shift hover actions (`ROW_HEIGHT = 64` preserved), WCAG AA/AAA soft-tint avatars across all 360 hues, framed `#ffffff` paper surface for `.html-body iframe` in dark mode, centered empty states with 36 px icons & keyboard-shortcut hints (`c` / `/` / `?`), search focus expansion + idle `/` badge, segmented Calendar/mini-month, Contacts, Filters, Settings & menus.
- **Admin UI:** original 16 px SVG icon set (`ui/icons.tsx`), grouped sidebar sections (`Overview`, `Directory`, `Operations`, `Account`), persisted `system`/`light`/`dark` theme switcher, 4-tile KPI Dashboard strip, shared `Breadcrumb` across all detail views, shared `EmptyState`, DNS status summary strip & aligned monospace `.dns-val` blocks with Copy buttons, pill `ConfirmButton`, mobile slide-out drawer with backdrop.
- **Automated regression guards:** alpha-composited WCAG AA (`>= 4.5:1`) contrast audits across light & dark modes added to both apps' Playwright suites; **101 / 101 Playwright e2e specs pass** (36 `e2e` + 34 `e2e:suite` + 3 `e2e:filters` Webmail; 28 `e2e` Admin UI), 0 horizontal overflows at 1440×900, 900×800, and 390×844.

---

## 2. Systemic Security Hardening (3 Adversarial Waves — 36 Classes Fixed)

**Commits:** `ce26dc3a` (`sec-deep-proto`), `2a2613da` (`sec-deep-core`), `1af8d0fc` (`sec-deep-r2`), `31d850f4` (`sec-deep-r3`)
**Docs:** `docs/sec-deep-proto/FINDINGS.md`, `docs/sec-deep-core/FINDINGS.md`, `docs/sec-deep-r2/FINDINGS.md`, `docs/sec-deep-r3/FINDINGS.md`

Every finding was proven with a failing exploit test first and fixed systemically at a single shared choke point.

### Critical (2)
1. **DP1 — Prototype pollution in JSON patchers:** blocked `__proto__`/`constructor`/`prototype` + enforced `Object.hasOwn` in JMAP `applyPatch` and MTA Hooks JSON Patch `parsePointer`/`locate` (plus **SD2** Groupware RFC 6901/`JSPROP` and **SD4** Config `merge`/`resolveRefs`/`setPath`).
2. **R3-1 — `COMPRESS=DEFLATE` zip-bomb DoS:** added sliding-window decompression-bomb guard in `packages/protocols/wire/src/socket-driver.ts` (`chunkSize: 16384`, `inflate.bytesWritten` 100:1 ratio cap after 1 MiB, covering `pending` bytes + pause on backpressure + repo-wide static guard).

### High (10)
3. **SD1 — CSRF token bypass via `Upgrade` header:** unsafe cookie-authenticated HTTP methods (`POST`/`PUT`/`PATCH`/`DELETE`) now unconditionally require both same-origin and valid `X-CSRF-Token` even when an `Upgrade` header is present (`auth/web/web-auth.ts`).
4. **SD3 — HTTP `//evil` origin spoofing & ACME port-80 open redirect:** shared `parseRequestUrl` in `haraka/http.ts`, reused by `onboard/responder-listener.ts` (plus **R2-7** standalone JMAP `node:http` adapter).
5. **DP2 — IMAP server-internal metadata exposure:** protected `/private/vendor/haraka/*` across IMAP `SETMETADATA`, `GETMETADATA`, `LIST RETURN (METADATA)`, and `NOTIFY`.
6. **DP3 — CalDAV cross-tenant isolation:** enforced tenant isolation in `principalOf`, `Scheduler.localAccount`, outbox `VFREEBUSY` (no `3.7`/`3.8` oracle), and local iTIP delivery (cross-tenant routes via iMIP).
7. **DP4 — Sieve runtime amplification:** added `maxStringLength` (256 KiB), `maxEditedBytes` (50 MiB), and per-iteration `foreverypart` step accounting.
8. **R2-1 — SQLite FTS5 trigram CPU DoS & IPC dispatch:** capped trigram MATCH queries at 64 chars (`MAX_TRIGRAM_TERM_CHARS`), fixed NUL/empty query crashes, and guarded IPC dispatch with `Object.hasOwn`.
9. **R3-2 — ManageSieve STARTTLS plaintext-pipeline smuggling (CVE-2011-0411):** `#upgrading` guard drops buffered plaintext bytes during STARTTLS; re-arms `pre-auth` timer on `UNAUTHENTICATE`.
10. **R3-3 — Delivery alias/list/group billion-laughs DAG bomb:** deduplicates visited DAG nodes and caps total expansion at 1,000 (`550 5.4.6`).
11. **R3-4 — JMAP Web Push hardening:** per-account 20-subscription cap (`overQuota`), P-256 curve membership validation on `p256dh`, `redirect: 'error'`, and 10 s default HTTP timeout.
12. **SD2 — Groupware RFC 6901 / `JSPROP` prototype pollution** (paired with DP1/SD4).

### Medium & Low (24 additional classes)
- **IPC & SSRF:** Unix sockets restricted to `0o600` (`0o700` dir), frame/line caps, store RPC allow-list (**SD6**); IPv4-translated IPv6 `::ffff:0:0:0/96` blocked in `public-net.ts` (**SD7**); Rspamd 1 MiB streaming cap via shared `readLimitedText` + `redirect: 'error'` + invalid milter header isolation (**R2-5**); ACME RFC 8555 base64url token validation + 1 MiB CA response cap (**R2-6**); MTA-STS 10k LRU cache + duplicate singleton key rejection (**R2-2**); TLS-RPT `rua` (8) & `mailto:` (8) fan-out caps (**R2-3**); doctor MTA-STS 64 KiB streaming cap (**SD9**).
- **Mailauth, Webmail, Auth & Protocols:** Mailauth ARC `min_bits` forwarding + RFC 7208 20 s SPF elapsed-time cap (**R2-4**); webmail sanitiser `<head>` crash, CSS escape/`image-set()` remote bypass, `<area>` `noopener` (**SD5**); OAuth `redirect_uri` check on token exchange (**SD8**) & loopback fragment/userinfo rejection (**R3-8**); JMAP EventSource/WS channel cap (16/user), `ping >= 1s`, filter tree depth/node caps, `ResultReference` fan-out cap (10k), `Blob/upload` bounds (**DP5**); JMAP `Mailbox/get` live `myRights` on non-owner accounts (**R3-5**, caught by post-perf audit!); MCP `mail_save_draft` `$draft` guard (**DP6**) & `operatorTools` segment validation (**DP7**); bounded `MemoryKv` (100k), `clamav` (64 KiB), `mtahooks` (16 MiB), `ban` RESP2 (16 MiB), IMAP `CATENATE` mid-stream limit (**DP8–DP9**); IMAP shared-mailbox `FETCH` view & guarded `%XX` decoding across IMAP/JMAP/DAV/admin/onboard/sharing (**DP10/SD8**); Sieve `reject` CR/LF sanitization (**R3-6**); legacy `config-memo` traversal + `copyConfig`/`jsonNotes` proto stripping (**R3-7**); LMTP-out reply bounds (**R3-9**); S3 XML numeric entity `RangeError` guard (**R2-8**).
- **Repo-wide systemic guard suite (`test/security/guards.test.ts`):** statically and behaviorally enforces HTTP URL origin safety, Unix-socket `0o600`/`0o700` permissions, `createInflateRaw` zip-bomb guards, and prototype-pollution fuzzing across JMAP, Groupware, Config, and MTAHooks on every CI run.

---

## 3. Profiling & Clean Performance Engineering (2 Waves)

**Commits:** `30a0c306` (`perf-storage`), `3c30ec9e` (`perf-ingest`), `5ef0ede7` (`perf-r2`)
**Docs:** `docs/perf-storage/RESULTS.md`, `docs/perf-ingest/RESULTS.md`, `docs/perf-r2/RESULTS.md`

### Key measured before/after wins (Apple M4 Pro, Node v24.22.1)

| Area / Benchmark | Before | After | Gain |
| --- | --- | --- | --- |
| Durable mailbox delivery, `direct_local = true`, `fsync=true`, macOS (`F_FULLFSYNC`) | 221 msg/s (2.75 ms CPU, 586 ms drain) | **888 → 1,484 msg/s** (0.81 ms CPU, 2.6 ms drain) | **4.0×–6.7× on macOS only.** On Linux EC2 (hv4b-20261203T143548Z) durable `direct_local` is 22–26% *slower* than the queued path; it wins only with `fsync=false` (see docs/p-perf/COMPARISON.md) |
| Multi-worker mailbox (`nodes=2, fsync=false, --direct-local --search fts5`, Round 2 paired) | 2,842 msg/s | **4,324 msg/s** | **+52% throughput, −21.0% CPU** |
| Outbound v4 (`--queue fs` / `--queue fs-nofsync`) | 873 / 7,102 msg/s | **1,130 / 8,287 msg/s** | **+29% (R1) + +16.7% (R2), −28–32% CPU** |
| `store-sqlite` idle read `status()` (in-process) | 63.6 µs (485 µs baseline) | **9.1 µs** | **7.0× faster** |
| `store-sqlite` store-process IPC `status()` | 752 µs (139.5 µs R1 → 124.6 µs R2) | **88.5 µs** (49.5 µs R1) | **up to 8.5× faster end-to-end** |
| `@haraka/message-index` `preview()` / `casemap()` / full builder | 2,199 ms / 75.6 ms / 449.9 ms | **21.5 ms / 1.9 ms / 246.8 ms** | **102.5× / 40.6× / 1.82×** |
| `@haraka/imap` `Writer` (10k FETCH) / `fetchMetaResponse` / `parser` | 49.4 ms / — / — | **20.0 ms** / **2.67×** / **1.29×** | **2.47×–2.67× faster** |
| `@haraka/jmap` `Mailbox/get` / `Email/query` | 93.6 ms / 85.6 ms | **9.9 ms / 23.4 ms** | **9.5× / 3.66× faster** |
| `@haraka/blob-pack` 4 KB reads (refcounted 16-handle LRU) | 143.3 ms | **40.9 ms (48.9k reads/s)** | **3.5× faster** |
| SMTP `MessageBody.bytes` (`dotStuffed`) / `Headers` / `NOOP` | 2.97× slower / 1.63× / 0.77 µs | **2.97× / 1.63× / 0.66 µs** | **100.00% coverage preserved** |
| `FsQueueStore.body` (4 KB) / `qfile.formatNative` / Groupware iCal+vCard | — | **2.26× / 2.16× / 1.31–1.75×** | **clean, zero leaks** |

---

## 4. Verification
- All worktrees merged cleanly into `main` and removed (only `c-clients` untouched per your request).
- Full `npm run ci` passes cleanly **without `--test-force-exit`**: licence gate, Biome lint + format, `tsc --noEmit`, untracked-file guard, coverage gate (100.00% on every `full`-list package, ≥95% everywhere), and full workspace build.
- All 101 Playwright e2e specs pass across Webmail (`e2e`, `e2e:suite`, `e2e:filters`) and Admin UI (`e2e`).
