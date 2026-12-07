# @haraka/onboard

Everything needed to put a mail domain on the internet: the DNS records to publish, a DNS doctor that checks them,
DKIM key management and ACME certificates, behind `/api/v1/onboard`. The `onboard` service (`config/services` line
`@haraka/onboard`, after `@haraka/auth`) runs in the server process; the admin UI's onboarding wizard is its client.
The `dkim` service (`config/services` line `@haraka/onboard/dkim`, before `deliver` and `outbound`) holds each
domain's DKIM keys: `dkim_sign` (relayed mail), outbound's DSNs and TLS reports and deliver's ARC sealer sign with
them, and onboard manages them. Without it each of those reads the key directory on its own and DSNs go unsigned.

## What it does

- Records for a domain: MX, A/AAAA, SPF, DKIM, DMARC, MTA-STS TXT and host, TLS-RPT, RFC 6186/8314 SRV, JMAP SRV,
  RFC 6764 CalDAV/CardDAV SRV and `TXT path=` (`_caldavs`/`_carddavs`, with `_caldav`/`_carddav` set to `.` over
  TLS), autoconfig/autodiscover names, and DANE TLSA (`3 1 1`) when enabled; also as a zone file.
- Doctor: resolves every record through the server's DNS service, checks PTR and forward-confirmed reverse DNS and
  fetches the HTTPS MTA-STS policy (one over 64 KiB is reported as too large); checks that `/.well-known/caldav` and
  `/.well-known/carddav` on the DAV host redirect to the DAV URL (not followed, verified HTTPS); reports what to
  publish or change.
- DKIM keys in `@haraka/outbound`'s signer layout (`<keys_dir>/<domain>/<selector>.pem`), RSA or Ed25519, with
  pending → active → retired rotation per algorithm (an RSA and an Ed25519 key sign side by side); activation checks
  that the TXT record resolves (or is forced) and retires the active key of the same algorithm. A retired key's
  record stays in the records (required) and the key cannot be deleted for `[dkim] retire_after`, while mail signed
  with it may still be verified.
- ACME (RFC 8555) HTTP-01 client and manager: account key, CSR, order, challenge responder on the shared listener (or
  a standalone port-80 listener), issuance, renewal before expiry; issued certificates are served to the TLS
  listeners through a cert store with live swap. `selfSignedCertificate` for first starts. At start the service
  orders certificates for the server's own name and the client host names (`mta-sts.`, `autoconfig.`,
  `autodiscover.`) of every domain it hosts (the directory's local domains, else smtp.ini `host_list`), leaving out
  the names a stored certificate or an order in flight already covers. An order holds at most 100 names (Let's
  Encrypt's limit per certificate), a domain's names together; the cert store answers each name (SNI) with the
  certificate that holds it.
- `/api/v1/onboard` behind `@haraka/auth` web sessions (CSRF, roles, tenant scoping) or the install's admin token
  (`Authorization: Bearer <http.ini [admin] token or admin.token>`, an operator, as on `/api/v1`):
  `domains/:domain/records`, `domains/:domain/doctor`, `domains/:domain/dkim` (list, generate, activate, delete),
  `certificates` (list, order), `certificates/orders/:id`.
- The ACME certificate store lists its certificates (`certStore.list()`), so the metrics report days to expiry per
  certificate (docs/METRICS.md).

## Public API

- Service: `service` (`onboardService()`), `onboardService({ dns?, fetchPolicy?, fetchRedirect?, acme?, now? })`. Uses
  `dnsServiceRef`, `webAuthServiceRef` (required for the API), `directoryServiceRef`, `adminTokenRef` and
  `dkimKeysRef`. HTTP mounts: `/api/v1/onboard`, and the ACME HTTP-01 responder when ACME is on. Provides a cert
  store for the server's TLS listeners when ACME is on. Health: `onboard`.
- `@haraka/onboard/dkim`: `service` (`dkimKeysService({ now? })`). Provides `dkimKeyStoreRef` and `dkimKeysRef`, one
  `DkimKeyDirectory` (`openDkimKeys(ctx)`: `[dkim] dir`, else `dkim_sign.ini keys_dir`); the onboard service manages
  that directory when the service is composed. A key activated through it signs the next message.
- `domainRecords`, `mxHosts`, `runDoctor`, `DkimKeyDirectory` (also a `DkimKeyStore` of the active keys, RSA
  first), `onboardMount`, `listenForChallenges`, `configDirOf`, `serviceHosts(domain)` (the client host names ACME
  orders), `uncovered(acme, names)`.
- ACME: `createAcmeManager`, `AcmeClient`, `AcmeError`, `AcmeProblemError`, `selfSignedCertificate`,
  `buildCertificate`, the CSR, JWS and DER helpers.
- `onboardConfigShape`, `OnboardConfig`.

## Configuration

`onboard.ini` (client host names and MTA-STS come from `autoconfig.ini`; the DKIM key directory defaults to
`dkim_sign.ini [main] keys_dir`):

| Section | Keys (defaults) |
| --- | --- |
| `[main]` | `mx` (empty = `config/me`), `ipv4`, `ipv6`, `ttl` (3600), `report_address` (empty = `postmaster@<domain>`) |
| `[spf]` | `all` (`-all`; `~all`), `include` |
| `[dmarc]` | `policy` (`quarantine`; `none`, `reject`), `adkim` (`r`), `aspf` (`r`) |
| `[dkim]` | `algorithm` (`rsa-sha256`; `ed25519-sha256`), `bits` (2048), `dir`, `retire_after` (`7d`; read at start) |
| `[dane]` | `enabled` (false; needs DNSSEC on the zone) |
| `[doctor]` | `timeout` (5s) |
| `[acme]` | `enabled` (false), `directory_url` (Let's Encrypt production), `email`, `dir` (empty = `<config>/acme`), `listen` (empty = no standalone responder), `renew_before_days` (30) |

## Standards

RFC 1035, 3596, 5321 (MX), 7208 (SPF), 6376 and 8463 (DKIM), 9989 (DMARC), 8461 (MTA-STS), 8460 (TLS-RPT), 6186 and
8314 (SRV), 6764 (CalDAV/CardDAV SRV, TXT, well-known), 7671 and 7672 (DANE), 8555 (ACME), 7638 (JWK thumbprint), 8620 §2.2 (JMAP SRV).

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/settings`, `@haraka/auth`, `@haraka/autoconfig`, `@haraka/outbound`, `haraka`
  (service types, `readSmtpConfig`, `adminTokenRef`), `@haraka/tld`; `mailauth` (tests).
- Used by: `bundle` (quickstart writes its DKIM key and records); `admin-ui` talks to its API.

## Tests

```sh
node --test 'packages/services/onboard/test/**/*.test.ts'
node conformance/admin/acme/pebble.ts   # real issuance from Pebble in a container (Docker)
```

The ACME tests run against a fake ACME server with real JWS checks (`conformance/admin/acme/`).

## Limits and gaps

- No DNS provider APIs: the operator publishes the records; the doctor checks them.
- ACME: HTTP-01 only (no DNS-01 or wildcards), no EAB, revocation, key rollover or ARI; failed orders are not kept;
  the cert store matches exact names only.

Details: [docs/s-admin/STATUS.md](../../../docs/s-admin/STATUS.md), [docs/s-admin/DECISIONS.md](../../../docs/s-admin/DECISIONS.md),
[docs/s-admin/api.md](../../../docs/s-admin/api.md), [docs/s-admin/acme/STATUS.md](../../../docs/s-admin/acme/STATUS.md).
