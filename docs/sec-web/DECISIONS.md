# sec-web decisions

| # | Decision | Why | Alternative | How to change it |
|---|---|---|---|---|
| W1 | One SSRF guard, `@haraka/core/public-net`, checked at connect time (node:net `lookup`), used by every request to a URL a user, client or remote DNS chose | A URL-text check misses DNS names and rebinding; one place covers every site | A per-site host pattern (what CIMD had) | Replace `publicFetch` or extend `NON_PUBLIC_V4/V6` |
| W2 | `publicFetch` never follows redirects | Each hop would need the same check; no caller needs one (MTA-STS forbids them) | Follow with a re-check per hop | Add a loop in `publicFetch` |
| W3 | CGNAT 100.64.0.0/10 counts as non-public | Tailscale and carrier NAT hosts are internal | Treat it as public | `NON_PUBLIC_V4`; or `jmap.ini [push] allow` per site |
| W4 | Operator-configured URLs (rspamd, ClamAV, MTA Hooks, ACME, own DAV URL) are not guarded | The operator chose them; they are often on loopback | Guard all with an allow list | Wrap those calls in `publicFetch` with `allow` |
| W5 | `/jmap/download` keeps the asked-for type except JavaScript types (octet-stream) and adds `CSP: sandbox` + `nosniff` | RFC 8620 §6.2 asks the server to honour `type`; sandbox neutralises HTML/SVG opened as a page; only a JS type can run as `<script src>` | Serve only an allow-list of types | `downloadHeaders` in jmap/src/server.ts |
| W6 | The webmail asks for and wraps every blob with `inertType` (raster images, PDF, text/plain; else octet-stream) | `blob:` URLs carry the app origin; headers do not travel with them | Re-type per call site | `inertType` in webmail/src/preview.ts |
| W7 | The shared HTTP listener adds `nosniff` and `X-Frame-Options: DENY` unless a mount sets them | Every mount shares the webmail/admin origin | Each mount sets its own | `BASELINE` in haraka/src/http.ts |
| W8 | STARTTLS resets relaying only when AUTH granted it | RFC 3207 §4.2; v3 relay ACLs set relaying at connect and must survive | Reset relaying always | `#tlsUp` in haraka/src/smtp/session.ts |
