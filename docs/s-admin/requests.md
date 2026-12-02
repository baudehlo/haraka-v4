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

## s-server (`packages/kernel/haraka`)

R1–R5 were built by s-admin at the orchestrator's request (small edits with tests in
`packages/kernel/haraka/test/certs-operator.test.ts`):

- R1 operator mounts also accept an s-auth web session whose principal has the `operator` role (CSRF enforced for
  cookies; another principal gets 403).
- R2 TLS listeners (wire and HTTPS) use `layeredCertStore` (`src/cert-stores.ts`): `certStoresExtensionPoint` stores
  and `HarakaService.certStores` before tls.ini, with `watch` hot swap. WP0 row in docs/wp0/changes.md.
- R3 `dkimSignPlugin({ configDir })`.
- R4 `systemResolver` is exported from `haraka`; bundle's copy is gone.
- R5 `haraka quickstart …` dispatches to `@haraka/bundle` (loaded on demand).

## Root files

- `.dockerignore` at the repository root (the Dockerfile builds from the root): `node_modules`, `**/node_modules`, `.git`, `coverage`, `.work`, `conformance/work`, `bench/v3`, `**/test-results`, `**/ui-dist`.
- `package.json` scripts: `"quickstart": "node packages/kernel/bundle/src/cli.ts quickstart"`, `"e2e:admin": "npm run e2e -w @haraka/admin-ui"`.
