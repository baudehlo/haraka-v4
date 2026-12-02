# sec-web status

Security review of the web and outbound-facing surfaces. Findings: `FINDINGS.md`; decisions: `DECISIONS.md`.

## Done

- F1 SSRF guard (`@haraka/core/public-net`) on OAuth CIMD, Web Push, TLS-RPT, MTA-STS, DNS doctor.
- F2 downloads never a script or a page of the origin; listener `nosniff`/`DENY` baseline; webmail `inertType`.
- F3 webmail `safeDecode` and remote-URL classification.
- F4 mailauth authserv-id parsing for RFC 8601 §5 removal.
- F5 STARTTLS discards AUTH-granted relaying.
- F6 OAuth authorize errors are pages, not redirects.
- F7 loopback operator trust needs a loopback Host (DNS rebinding).
- F8 HTTPS listener honours `tls.ini min_version`; F9 autodiscover malformed path → 404.

## Gaps / next

- Backscatter (O1 in FINDINGS.md) needs a product decision.
- Not yet probed: admin UI rendering pass beyond grep, MCP resource rendering.

## Re-run

    node --test packages/kernel/core/test/public-net.test.ts packages/services/auth/test/oauth.test.ts packages/protocols/jmap/test/push.test.ts \
      packages/protocols/jmap/test/push/webpush.test.ts packages/protocols/jmap/test/blob.test.ts packages/services/outbound/test/tls-rpt-send.test.ts \
      packages/services/outbound/test/mta-sts.test.ts packages/services/onboard/test/doctor.test.ts packages/services/webmail/test/sanitise.test.ts \
      packages/services/webmail/test/client.test.ts plugins/mailauth/test/mailauth.test.ts packages/kernel/haraka/test/session.test.ts \
      packages/kernel/haraka/test/admin.test.ts
