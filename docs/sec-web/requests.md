# sec-web requests for shared root files

## CHANGELOG.md

- fix(security): guard server-side fetches (SSRF)
- fix(security): inert types for JMAP downloads
- fix(security): nosniff and DENY on every response
- fix(webmail): safe percent-decoding, remote URLs
- fix(mailauth): parse authserv-id when removing
- fix(smtp): STARTTLS drops AUTH relaying
- fix(oauth): no redirect on authorize errors
- fix(http): loopback trust needs a loopback Host
- fix(http): HTTPS honours tls.ini min_version
- fix(autoconfig): 404 on malformed JSON path

## Shared files touched (minimal)

- packages/kernel/core/package.json: new export `./public-net`; packages/kernel/core/src/public-net.ts (new).
- packages/kernel/haraka/src/http.ts: `BASELINE` headers in `sendResponse`.
- packages/kernel/haraka/src/create-server.ts: `loopbackRequest` for token-less operator routes.
- packages/kernel/haraka/src/smtp/session.ts: `#tlsUp` resets AUTH-granted relaying.
