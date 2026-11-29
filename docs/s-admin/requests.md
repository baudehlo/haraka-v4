# s-admin requests (files outside s-admin's directories)

## CHANGELOG.md (root)

- feat(onboard): DNS records and the DNS doctor
- feat(onboard): DKIM key generation and rotation
- feat(onboard): ACME HTTP-01 certificates
- feat(autoconfig): Thunderbird, Outlook, Apple setup
- feat(autoconfig): serve the MTA-STS policy
- feat(admin-ui): operator and self-service web UI
- feat(bundle): haraka quickstart
- feat(bundle): Dockerfile and Compose example

## s-server (`packages/haraka`)

- R1 `authorize` for `operator` mounts: also accept a request that `services.find(webAuthServiceRef)?.verifyRequest(request)` verifies with a principal holding the `operator` role (that check enforces CSRF for cookies). Today `/api/v1/queue`, `readyz`, `metrics`, `explain` answer only the http.ini token or a loopback peer, so the admin UI's queue and dashboard work only from localhost.
- R2 The wire driver's TLS certificates come from tls.ini read once at boot (`certStore` in create-server.ts). Please consult `certStoresExtensionPoint` stores (core) before tls.ini and honour `CertStore.watch` to swap the SecureContext; onboard's ACME manager provides a `CertStore` (`AcmeManager.certStore`) and would register it there. Until then a certificate issued by ACME is used by DANE records only; copy it to tls.ini's files and restart.
- R3 `dkimSignPlugin()` is created without `configDir`, so a relative `dkim_sign.ini keys_dir` resolves against the process's working directory, not the config directory. Pass `configDir` (onboard resolves it against the config directory). Quickstart writes an absolute path meanwhile.
- R4 Export `systemResolver` from `haraka`, so `@haraka/bundle` can drop its copy (`packages/bundle/src/dns.ts`).
- R5 CLI: `haraka quickstart …` should call `runQuickstartCli(argv, io)` from `@haraka/bundle` (usage `QUICKSTART_USAGE`); today `node packages/bundle/src/cli.ts quickstart <domain>`.

## Root files

- `.dockerignore` at the repository root (the Dockerfile builds from the root): `node_modules`, `**/node_modules`, `.git`, `coverage`, `.work`, `conformance/work`, `bench/v3`, `**/test-results`, `**/ui-dist`.
- `package.json` scripts: `"quickstart": "node packages/bundle/src/cli.ts quickstart"`, `"e2e:admin": "npm run e2e -w @haraka/admin-ui"`.
