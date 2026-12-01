# sec-web findings: webmail, admin UI and outbound-facing surfaces

Scope: webmail and admin UI rendering, HTTP response hardening, SSRF from server-side fetches, open relay, mail
authentication results, TLS. Attackers: an unauthenticated internet client, an authenticated user attacking others,
hostile message content, a hostile remote server or DNS zone. Findings stay in this repo. Paths are under `packages/`.

Severity is CVSS-style reasoning: who can reach it, what they gain, what they need.

## F1 Server-side requests reach loopback, private and metadata addresses (SSRF) — medium

- **Class:** a server-side HTTP request to a URL or host name that a user, a remote domain's DNS or a client chose.
- **Root cause:** each site checked the URL text, or nothing. `auth/src/oauth/server.ts` `publicHost` matched host
  names and literals by pattern, so `https://localhost.:port/`, `https://[64:ff9b::7f00:1]/`, `https://[2002:7f00:1::1]/`
  and any DNS name pointing at 127.0.0.1 passed; and a check before the request cannot see DNS rebinding.
- **Sites (all fixed through one guard):**

| Site | URL chosen by | Before | Now |
| ---- | ------------- | ------ | --- |
| OAuth client ID metadata document (`auth/src/oauth/server.ts`) | anyone (unauthenticated `/oauth/authorize?client_id=`) | GET to any name that passed the pattern | `publicFetch` |
| JMAP PushSubscription verification and pushes (`jmap/src/push/webpush.ts`) | any authenticated user | POST to any https URL (http with `allow_http_push`), redirects followed | `publicFetch` + `jmap.ini [push] allow` |
| TLS-RPT report POST (`outbound/src/tls-rpt-send.ts`) | the `_smtp._tls` TXT of any domain we deliver to | POST to any https URL, redirects followed | `publicFetch` |
| MTA-STS policy fetch (`outbound/src/mta-sts.ts`) | the recipient domain's DNS (`mta-sts.<domain>`) | connect to any address | `publicOnly` in its own DNS lookup |
| DNS doctor MTA-STS check (`onboard/src/doctor.ts` `defaultFetchPolicy`) | the domain in the admin request | GET to any address | `publicFetch` |

- **Fix:** `@haraka/core/public-net`. `isPublicAddress` refuses IANA special-purpose blocks (RFC 6890 registries:
  loopback, RFC 1918, CGNAT, link-local and metadata, benchmarking, documentation, multicast, reserved, ULA, IPv6
  link-local and site-local) and checks the IPv4 address inside IPv4-mapped and NAT64 addresses; 6to4 and the
  IPv4-compatible block are refused whole. `publicLookup` runs at connect time (node:net `lookup`), so the address
  checked is the address used: DNS rebinding cannot pass. `publicFetch` also checks address literals (node:net skips
  `lookup` for them), refuses non-http(s) schemes and never follows a redirect. `addressList` opens CIDRs an
  operator names.
- **Tests:** core/test/public-net.test.ts (address table, lookup, fetch never connects); auth/test/oauth.test.ts
  `OAuth client ID metadata documents and SSRF` (failed before: 1 connection); jmap/test/push.test.ts `push endpoints
  and SSRF` (failed before: 3 deliveries to loopback); jmap/test/push/webpush.test.ts; outbound/test/tls-rpt-send.test.ts
  `never POSTs to a non-public address` (failed before); outbound/test/mta-sts.test.ts `never connects to a non-public
  policy host` (failed before); onboard/test/doctor.test.ts `the default policy fetcher reaches only public addresses`.
- **Residual:** a public address that forwards to an internal one (an open proxy) is out of reach of any address
  check. Operator-configured URLs stay unguarded on purpose (rspamd, ClamAV, MTA Hooks endpoints, ACME directory,
  the doctor's `.well-known` redirect check of the server's own DAV URL): the operator chose them.

## F2 Message bytes served on the app origin as a script or a page — low

- **Class:** bytes from a message or upload, served or wrapped on the webmail/admin origin with a type a browser
  executes or renders.
- **Root cause:** `/jmap/download` used the `accept` query parameter (RFC 8620 §6.2, chosen by whoever writes the URL)
  as Content-Type, without `nosniff`: `accept=text/javascript` made any blob a script that `script-src 'self'` of the
  webmail and admin UI admits, and a service worker script. The webmail made `blob:` URLs (same origin) with the part's
  own type: a `cid:` image part typed text/html or SVG, opened with "Open image in new tab", became a page of the
  webmail origin.
- **Fix:** server: `downloadHeaders` in jmap/src/server.ts serves JavaScript MIME types (WHATWG MIME Sniffing §4.6) as
  application/octet-stream and adds `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff`. Client: the
  webmail's one download path (`JmapClient.download`/`downloadUrl`) asks for and types every blob with `inertType`:
  raster images, PDF and text/plain keep their type, everything else is octet-stream. Listener: every response of the
  shared HTTP listener (`haraka/src/http.ts` `sendResponse`, and its 500 path) carries `nosniff` and
  `X-Frame-Options: DENY` unless the mount sets its own.
- **Tests:** jmap/test/blob.test.ts `never serves blob bytes as a script or an active document` (failed before);
  webmail/test/client.test.ts `a downloaded blob never carries a type…` (failed before); haraka/test/admin.test.ts
  `every response is unsniffable and unframeable`.
- **Residual:** an HTML attachment the user downloads and opens from disk is a file:// page, outside this origin.

## F3 One hostile message breaks the webmail reader; remote URLs not counted as remote — medium / low

- **Class:** percent-decoding and URL classification of message-controlled text in the webmail.
- **Root cause:** `sanitise.ts` decoded `cid:` URLs with `decodeURIComponent`, which throws on malformed input
  (`<img src="cid:%E0%A4%A">`): the reader's render threw for that message. Remote URLs were found by the pattern
  `^(https?:)?//`, which misses `http:host/x`, `\\host/x` and relative URLs of this origin; the frame CSP still blocked
  them, but the reader showed no "Load images" bar and kept them out of the count.
- **Fix:** `safeDecode` in webmail/src/format.ts is the one decoder for message and link text (sanitiser, routes,
  reader mailto); `isRemote` treats everything except `data:` and `blob:` as remote.
- **Tests:** webmail/test/sanitise.test.ts `malformed percent-encoding…`, `anything that is not data: or blob:…`.
- **Residual:** CSS escapes (`u\72l(`) are not counted; the frame CSP (`img-src data: blob:`) still blocks the load.

## F4 Forged Authentication-Results survive under another spelling of our authserv-id — low

- **Class:** RFC 8601 §5 removal of fields that claim this server's authserv-id.
- **Root cause:** mailauth removed fields matching `^\s*<id>\s*;`. RFC 8601 §2.2 allows CFWS and a version after
  the id: `mx.test 1;`, `(c) MX.TEST (x);`, `"mx.test";` and a folded id survived. Only with
  `smtp.ini [headers] clean_auth_results=false` (default true removes every incoming field); our own field is still
  prepended first, which the iMIP sender check (`dav/src/scheduling/inbound.ts`) reads.
- **Fix:** `authservId()` parses the id (comments, CFWS, version, quotes); the policy removes every field whose id is
  ours. The test kit's `remove(name, string)` now compares the unfolded value, as the server's HeaderEditor does.
- **Tests:** mailauth/test/mailauth.test.ts `removes ours however the authserv-id is spelled` (failed before: 5 fields).

## F5 STARTTLS kept the relaying that AUTH granted before it — low/medium

- **Class:** session state carried across STARTTLS (RFC 3207 §4.2: discard knowledge obtained before TLS).
- **Root cause:** `#tlsUp` cleared `session.auth` but not `relaying`. SCRAM is offered without TLS (no plaintext
  password), so on port 25 a client could AUTH, STARTTLS, and relay with `auth = null`: the queued item had no
  `origin.auth`, the Received line said ESMTPS, and a `sender_check` on that listener was skipped.
- **Fix:** when AUTH had succeeded, `#tlsUp` resets relaying, the legacy `auth_user`/`auth_method` notes and the
  cached submitter; relaying from other sources (a v3 relay ACL at connect) stays, as in v3.
- **Tests:** haraka/test/session.test.ts `STARTTLS discards relaying that AUTH granted before it` (failed before: 250).

## F6 OAuth authorize errors redirect to any registered URI (open redirector) — low

- **Class:** a redirect from this origin to a URI that someone other than the operator chose, without user action.
- **Root cause:** `/oauth/authorize` answered request errors (`unsupported_response_type`, `invalid_request`,
  `invalid_target`, `invalid_scope`) with a 303 to the client's redirect URI before the user saw anything. Anyone can
  register a client with any https redirect URI (RFC 7591 DCR, or a CIMD document), so
  `https://mail.example/oauth/authorize?client_id=…&response_type=x` bounced a victim to any site from the mail domain.
- **Fix:** RFC 9700 §4.11.2: errors before the user acts are an error page (400). Redirects happen only after the
  consent form: the code, or `access_denied` when the user denies or ticks nothing.
- **Tests:** auth/test/oauth.test.ts `refuses bad authorization requests without redirecting anywhere` (asserts no
  Location for each error; failed before).

## F7 DNS rebinding reaches the token-less operator API from a browser on the server — medium

- **Class:** trust granted to a loopback peer over HTTP.
- **Root cause:** with no `http.ini [admin] token` (the default), `/api/v1` operator routes (queue list, explain, remove,
  metrics) trusted any request whose peer was 127.0.0.1/::1. A web page open in a browser on the server host (a
  desktop or `haraka quickstart` install) can rebind its own name to 127.0.0.1 and call those routes from loopback,
  with its own name in `Host`.
- **Fix:** `loopbackRequest` in haraka/src/create-server.ts (the one place loopback trust is granted) also requires a
  loopback Host (`localhost`, `*.localhost`, `127.x.y.z`, `[::1]`). The CLI already connects by IP.
- **Tests:** haraka/test/admin.test.ts `loopback trust needs a loopback Host` (failed before: 200 for a foreign Host).
- **Residual:** a local process (not a browser) on the host is trusted as before; set a token on shared hosts.

## F8 The HTTPS listener ignored `tls.ini min_version` — low

- **Class:** TLS protocol floor per listener.
- **Root cause:** SMTP/IMAP/POP3 listeners took `tls.ini [main] min_version`; the shared HTTP(S) listener (JMAP,
  webmail, admin, DAV, OAuth) used Node's default (TLS 1.2), so `min_version = TLSv1.3` left HTTPS at 1.2.
- **Fix:** `startHttp` takes `tls.minVersion` for the server and every SNI context; create-server passes the ini value.
- **Tests:** haraka/test/admin.test.ts `the HTTPS listener honours tls.ini min_version` (failed before: TLSv1.2).

## F9 Malformed percent-encoding in the autodiscover JSON path answered 500 — low

- **Root cause:** `decodeURIComponent` on the path segment threw; the listener logged an error and answered 500.
- **Fix:** autoconfig `safeDecode`: an undecodable address matches nothing (404).
- **Tests:** autoconfig/test/service.test.ts (malformed segment → 404).

## Open (documented, not changed)

- **O1 Backscatter after acceptance — medium, needs a product decision.** Mail accepted from an unauthenticated
  port-25 client can still produce a DSN to its (possibly forged) envelope sender: a Sieve `reject`/`ereject` at
  delivery (deliver/src/service.ts returns `rejected` with a DSN), a store error about the recipient, a failed
  forward (through SRS back to the original sender), and `NOTIFY=SUCCESS` (with `RET=FULL` the DSN returns the whole
  message). These follow RFC 3461 and RFC 5429 §2.1, as Postfix and Dovecot do. Options: refuse at RCPT/DATA where
  the outcome is known (quota, a Sieve reject evaluated before the 250), or drop DSNs for unauthenticated mail whose
  SPF result was not `pass`. The one place for the second is the DSN enqueue in outbound (`dsn.ts`), with the SPF
  result carried in the queue item notes.

## Checked and sound

| Area | Why it holds | Evidence |
| ---- | ------------ | -------- |
| Message HTML rendering | DOMPurify (html profile, forms/frames/meta/base/link/media forbidden, URI allow-list) inside a `sandbox` frame without `allow-scripts`, with its own CSP meta first; mXSS probes (style `</head>`, noscript, svg/math style, template) produce no handler or script | webmail/test/sanitise.test.ts, probe run 2026-12-01 |
| Remote content | frame CSP `img-src data: blob:` (`font-src data:`, `default-src 'none'`) until the reader allows it; contact photos only `data:image/` | sanitise.ts `frameCsp`, card.ts `photoOf` |
| Headers, subjects, filenames, contacts | Preact escapes text; no `dangerouslySetInnerHTML`; links from text only http(s)/mailto (`linkify`), `tel:` digits only | grep of ui/ |
| Clickjacking | webmail, admin UI, OAuth pages: `frame-ancestors 'none'` + `X-Frame-Options: DENY`; now the listener default too | config.ts, page.ts |
| CSRF | `__Host-` cookie, SameSite=Strict, `X-CSRF-Token` and Origin check on unsafe methods | auth/src/web/web-auth.ts |
| Service worker | scope `/webmail/`, caches only GETs under it (static app files, `config.json`); JMAP and `/auth` are outside the scope | ui/sw.ts |
| STARTTLS command injection (server) | plaintext pipelined after STARTTLS is discarded (RFC 3207 §4.2) | smtp/src/server-engine.ts |
| Outbound TLS | enforcing modes (verify, enforced MTA-STS, DANE, REQUIRETLS) never fall back to cleartext; DANE needs STARTTLS and a TLSA match; certificate name = MX name | outbound/src/transport.ts, smtp/src/client-policy.ts |
| CORS | JMAP and OAuth answer `*` without credentials; MCP reflects only listed origins | jmap/src/server.ts, mcp/src/http.ts |
| DAV XML | own parser refuses DOCTYPE and every entity but the five predefined (no XXE, no entity expansion) | dav/src/xml.ts |
| Autoconfig | addresses match a strict pattern before use; XML and plist values escaped | autoconfig/src/config.ts `parseAddress`, xml.ts |
| Open relay | only AUTH sets relaying natively; source routes, percent hacks, quoted locals, literals, trailing dots refused on port 25 | haraka/test/session.test.ts `no open relay through…` |
| XCLIENT / PROXY | XCLIENT only from `[xclient] hosts`, checked against the current peer (a client cannot repeat it); LOGIN= never grants relaying; PROXY only from `proxy_trusted` | session.ts `#xclient`, wire socket-driver |
| Plaintext AUTH | PLAIN/LOGIN refused without TLS in `start()`, not only hidden (`plaintext_without_tls=false`) | auth/src/sasl/service.ts |
| Outbound MX to loopback/link-local | skipped unless `local_mx_ok` (s-outbound O6); LAN MX hosts allowed on purpose | outbound/src/mx.ts |
| JMAP header From | EmailSubmission refuses a From the user may not send as (`forbiddenFrom`), so iMIP alignment cannot be faked through JMAP | jmap/src/mail/submission.ts |
