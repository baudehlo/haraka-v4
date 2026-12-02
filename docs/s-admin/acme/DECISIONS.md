# s-admin / acme: decisions

Each entry: decision, why, main alternative, how to change it.

## D1. Native client on node:crypto; no `acme-client` npm package

- **Decision:** a small RFC 8555 client in `packages/services/onboard/src/acme/` with its own ASN.1 DER writer for the CSR.
- **Why:** `acme-client` 5.4.0 is MIT, but its dependency tree (checked with `npm view`, not installed) brings
  `node-forge` (`(BSD-3-Clause OR GPL-2.0)`: passes our gate only by choosing the BSD arm), `axios` (+ `form-data`,
  `follow-redirects`, `proxy-from-env`, `https-proxy-agent`), `debug`, `asn1js`, and `@peculiar/x509` with nine
  `@peculiar/asn1-*` packages, `tsyringe`, `reflect-metadata` (Apache-2.0), `tslib` (0BSD). All permissive, but about
  20 packages for what is one HTTP-01 flow, two signature formats and one DER structure. node:crypto already signs
  ES256/RSA, exports SPKI and JWK, and parses certificates (`X509Certificate`); `fetch` is built in.
- **Alternative:** depend on `acme-client` (DNS-01, EAB and wildcards come for free).
- **Change:** replace `AcmeClient` behind `createAcmeManager`; the manager and its tests use only `obtain()`.

## D2. ES256 account key as a private JWK file

- **Decision:** `<dir>/account.jwk` holds the P-256 private key as JWK (mode 0600), created on first use; the account
  is found again by key (newAccount answers 200 for a known key), so no account URL is stored.
- **Why:** JWK is what the protocol speaks; one file, no PEM↔JWK conversion. Rediscovery keeps the file the only state.
- **Alternative:** PEM key plus a stored `kid`.
- **Change:** `store.ts` `loadAccountKey`.

## D3. Order lifecycle in memory, issued orders on disk

- **Decision:** `order()` returns at once (`pending`), runs in the background, moves to `ready` when the CA's order is
  ready, then `valid` or `invalid` with `error` set to the problem text. Only issued orders persist
  (`<first-name>/order.json`); a failed order disappears on restart. An order for a name set already running returns
  the running order.
- **Why:** the admin API polls `GET /orders/:id`; a failure needs no durable record beyond the warning log line.
- **Alternative:** persist every order, or a job queue.
- **Change:** `manager.ts` `run`.

## D4. Retry policy

- **Decision:** retry only `badNonce`, once (RFC 8555 §6.5). 5xx, `rateLimited` and every other problem end the order
  `invalid` with an `AcmeProblemError` (type, status, subproblems, `retryAfterMs`). Polling waits for Retry-After,
  capped at `maxRetryAfterMs` (30 s), else `pollIntervalMs` (2 s), and gives up after `pollTimeoutMs` (5 min).
- **Why:** the daily renewal timer is the retry for everything else; hammering a rate-limited CA makes it worse.
- **Alternative:** exponential backoff inside one order.
- **Change:** `client.ts` `#post` / `#poll`.

## D5. Renewal

- **Decision:** `start()` checks once and then every `renewIntervalMs` (24 h, unref'd); a certificate is due within
  `renewBeforeDays` (30) of notAfter. A renewal uses a fresh certificate key.
- **Alternative:** ARI (RFC 9773 renewal info) windows.
- **Change:** `renewDue` in `manager.ts`.

## D6. CertStore lookup by exact name

- **Decision:** `lookup(servername)` lower-cases, drops a trailing dot, and matches the SAN dNSNames of stored
  certificates exactly. Wildcard names are refused by `order()` (HTTP-01 cannot validate them).
- **Change:** `certStore` in `manager.ts`.

## D7. Certificate keys: ECDSA P-256 default, RSA 2048 option (`keyType`)

- **Why:** P-256 is small and every current client accepts it; RSA for old clients.
- **Change:** `keyType` option.

## D8. The test CA and `selfSignedCertificate` share one X.509 builder (`x509.ts`)

- **Decision:** `buildCertificate` (TBSCertificate + signature) lives in `src`, used by `selfSignedCertificate`
  (requested by s-admin for `haraka quickstart`) and by the fake CA in `conformance/admin/acme/ca.ts`.
- **Why:** one DER writer, tested once; the self-signed certificate is checked by a real TLS handshake.

## D9. Pebble black box via `host.docker.internal`

- **Decision:** `conformance/admin/acme/pebble.ts` runs the image pinned by digest, publishes 14000 on 127.0.0.1, sets
  the VA's `httpPort` to the responder port (31880, in this branch's range), and orders `host.docker.internal` so the
  VA really fetches the key authorization from the host (no `PEBBLE_VA_ALWAYS_VALID`). Pebble's HTTPS CA is copied
  out of the container and added with `tls.setDefaultCACertificates`.
- **Alternative:** a DNS server container mapping test names to the host.
- **Change:** `pebble.ts`; `PEBBLE_IMAGE`, `PEBBLE_RESPONDER_PORT` env.

## Sources read

RFC 8555 (ACME), RFC 7515/7518/7638 (JWS, JWA, JWK thumbprint), RFC 2986 (PKCS#10), RFC 5280 (X.509), RFC 5758,
RFC 4055, X.690 (DER), RFC 9110 §10.2.3 (Retry-After), RFC 7807; Node.js crypto/tls docs; Pebble's README (config keys,
the minica path). No ACME client or server source was read; Pebble ran only as a container.
