# m-mtaauth STATUS

Branch `m-mtaauth` (worktree `haraka-v4-m-mtaauth`), from main a345df8d. Two items, one commit each.

## 1. Mail authentication on relaying sessions

Bug seen live: an iPhone ESMTPSA submission from a home IP was stamped `spf=fail … dmarc=fail (p=QUARANTINE)` and
Received-SPF, and to a local recipient would have been filed in Junk by the `junk` policy. The native checks ran on
outgoing mail.

- `spf`, `dkim`, `arc`, `dmarc` and `auth_results` read `<name>.ini [skip] relaying` and `auth` (both true; v3's spf
  plugin had the same keys, default false, but skipped private client IPs). A relaying or authenticated session gets no
  findings and no Authentication-Results or Received-SPF field; a field claiming our authserv-id is still removed.
- Tests: `packages/kernel/haraka/test/mailauth-relay.test.ts` through real SMTP sessions (AUTH PLAIN submission, a relay
  ACL, an unauthenticated control, a forged A-R field); `plugins/mailauth/test/mailauth.test.ts` for the `[skip]` keys.
- Docs: plugins/mailauth/README.md, packages/kernel/haraka/v3-to-v4.md, docs/s-outbound/DECISIONS.md A19.
