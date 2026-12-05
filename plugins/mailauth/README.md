# @haraka/mailauth

Inbound mail authentication as native checks: SPF, DKIM, ARC and DMARC (RFC 9989), the Authentication-Results header,
and Junk filing from the findings. The plugins ship with the server (`builtinPlugins` in `haraka`) and run in the SMTP
session when `config/plugins` names them; verification uses the `mailauth` library (MIT) over the server's DNS
service.

## What it does

- `spf` check (phase `mail`): SPF on MAIL FROM, or on HELO for the null sender. Findings `mfrom`, `domain`. No verdict
  by default; an operator can add `mfrom=fail = reject 550 5.7.23` under `spf.ini [policy]`.
- `dkim` check (`data_post`): verifies every signature (RSA, Ed25519). Findings `result` (pass when any passes),
  `pass`, `fail` (signing domains), `signatures`.
- `arc` check (`data_post`): ARC chain verification, no sealing. Findings `result`, `instance`.
- `dmarc` check (`data_post`): RFC 9989 with the DNS Tree Walk (`sp=`, `np=`, `t=y`, relaxed alignment through
  Organizational Domains). Findings `result`, `policy`, `domain`, `from`, `disposition`. Defaults:
  `disposition=reject` → 550 5.7.1, `result=temperror` → 451 4.7.5.
- `auth_results` policy (`data_post`): writes one Authentication-Results field (and Received-SPF) and removes fields
  that already carry our authserv-id.
- Relaying and authenticated sessions (submission, a relay ACL) get none of the checks and neither header: `[skip]` in
  each ini file, `relaying` and `auth` true by default. SPF, DKIM and DMARC on a user's submission only report the
  user's home IP and their unsigned MUA, and a `dmarc=fail` would file their outgoing mail in Junk.
- `junk` policy and `junk_classify` (`deliver_classify`): rules over findings (default: DMARC `quarantine`, Rspamd
  `add_header`/`rewrite_subject`) mark the transaction; the delivery step files each local copy in the Junk mailbox.

## Public API

- Checks and policies: `spfCheck`, `dkimCheck`, `arcCheck`, `dmarcCheck`, `authResultsPolicy`, `junkPolicy`,
  `junkClassify`, `junkNote`.
- `verifySpf`, `verifyDkim`, `verifyArc`, `verifyDmarc`, `verificationsOf` (results shared per transaction so DMARC
  reuses SPF and DKIM), `mailauthResolver(dns, signal)`.
- Config shapes: `authConfigShape`, `authResultsConfigShape`, `junkConfigShape`.

## Configuration

| File | Keys (defaults) |
| --- | --- |
| `spf.ini`, `dkim.ini`, `arc.ini`, `dmarc.ini` | `[main] strict` (false), `min_bits` (1024), `me` (host name); `[skip] relaying`, `auth` (true: skip the check for a relaying or authenticated session); `[policy]` `finding=value` rules |
| `auth_results.ini` | `[main] authserv_id` (host name), `received_spf` (true); `[skip] relaying`, `auth` (true: neither field is added) |
| `junk.ini` | `[main] rules` (`dmarc.disposition=quarantine,rspamd.action=add_header,rspamd.action=rewrite_subject`), `mailbox` (`Junk`) |

Enable with `config/plugins` lines `spf`, `dkim`, `arc`, `dmarc`, `auth_results`, `junk`, `junk_classify`.

## Standards

RFC 7208 (SPF), 6376 (DKIM), 8463 (Ed25519), 8301 (key sizes), 8617 (ARC, verify only), 9989 (DMARC), 8601
(Authentication-Results).

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/config`, `@haraka/smtp`, `@haraka/deliver`; `mailauth` (MIT).
- Used by: `haraka` (built-in plugins).

## Tests

```sh
node --test 'plugins/mailauth/test/**/*.test.ts'
node conformance/mailauth/blackbox.ts   # Rspamd, Redis and ClamAV containers (Docker)
```

Test messages are signed with `@haraka/outbound`'s DKIM signer and sealed with mailauth; DNS comes from fixtures,
including SERVFAIL.

## Limits and gaps

- No ARC sealing.
- No DMARC aggregate or failure reports.

Details: [docs/s-outbound/STATUS.md](../../docs/s-outbound/STATUS.md) (mail authentication section),
[docs/s-outbound/DECISIONS.md](../../docs/s-outbound/DECISIONS.md).
