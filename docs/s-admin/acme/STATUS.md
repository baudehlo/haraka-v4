# s-admin / acme: status

Branch `s-admin-acme`. Native RFC 8555 HTTP-01 client and the `AcmeManager` the onboard service wires in.

## Done

- `packages/services/onboard/src/acme/`: `der.ts` (DER writer), `csr.ts` (PKCS#10, P-256/RSA-2048), `x509.ts`
  (`buildCertificate`, `selfSignedCertificate`), `jws.ts` (ES256 flattened JWS, RFC 7638 thumbprint), `client.ts`
  (`AcmeClient`, `AcmeError`/`AcmeProblemError`), `responder.ts` (HTTP-01 `HttpMount`), `store.ts` (atomic files),
  `manager.ts` (`createAcmeManager`, `Certificate`, `AcmeOrder`), `index.ts` exports all.
- Storage: `<dir>/account.jwk` (0600), `<dir>/<first-name>/{key.pem (0600), cert.pem, order.json}`, temp + rename.
- Logs: every manager line is `[LEVEL] [admin] [acme] …`.
- `conformance/admin/acme/`: fake ACME server (`server.ts`: real JWS verification, nonces, forced badNonce, orders,
  authorizations, HTTP-01 fetched from the client's responder on a real listener, CSR signature and SAN checks,
  issuance from `ca.ts`), DER reader, Pebble runner.
- Tests (`packages/services/onboard/test/acme-*.test.ts`, node:test, port 0, temp dirs removed): DER/CSR/JWS/X.509 units;
  client end to end and every error (invalid challenge, 404 responder, rejectedIdentifier with subproblems, 5xx,
  rateLimited + Retry-After, badNonce retry, AbortSignal on a hung request and while polling, bounded Retry-After,
  poll timeout, protocol violations); manager (issue, files and modes, certStore lookup, watch, restart reload,
  renewal of a near-expiry certificate via `renewDue` and at `start()`, failures, stop); the fake server's own RFC
  checks; `selfSignedCertificate` over a real TLS handshake (EC and RSA, TLS 1.3 and 1.2).
- CSR, the test CA's certificates and `selfSignedCertificate` were also checked once with LibreSSL 3.3.6
  (`openssl req -verify`, `openssl verify`, `openssl x509 -text`).
- Coverage of the acme files: 100% lines; branches 100% in src except two `??` defaults in `client.ts`.

## Pebble black box (2026-11-29)

`node conformance/admin/acme/pebble.ts`, image
`ghcr.io/letsencrypt/pebble@sha256:0c81f05db371f436c97fb894bd6d2ab8fc9c8e2ce40f8bef8a8e15941bcd75ef`, real HTTP-01
validation through `host.docker.internal:31880`:

```
pebble …: host.docker.internal -> valid in 2454 ms
  [0]  <- CN=Pebble Intermediate CA 05e9ac until 2027-02-27T03:39:07.000Z (DNS:host.docker.internal)
  [1] CN=Pebble Intermediate CA 05e9ac <- CN=Pebble Root CA 67911b until 2056-11-29T03:39:07.000Z
```

The container (`s-admin-acme-pebble-…`) is removed at the end of each run.

## Gaps

- Out of scope: DNS-01, wildcards, EAB, revocation, key rollover, account deactivation, ARI.
- Failed orders are not persisted (DECISIONS D3).
- `certStore.lookup` is exact-name only.

## Requests

- None for shared root files. The parent re-exports `packages/services/onboard/src/acme/index.ts`; `Certificate` and
  `AcmeOrder` (docs/s-admin/api.md) are defined in `manager.ts`, so the parent should import them from there.
