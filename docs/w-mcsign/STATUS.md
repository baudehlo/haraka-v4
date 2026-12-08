# w-mcsign STATUS

## Done

- **Apple profile check** (`examples/clients/check.ts`, `verifyProfile` in `lib.ts`). Tailnet mode failed with
  LibreSSL 3.3.6 `Verify error:unsupported certificate purpose` (OpenSSL 4.0.3: `unsuitable certificate purpose`).
  The server's CMS signature already carries the leaf and the intermediates; the Let's Encrypt leaf from
  `tailscale cert` has the serverAuth EKU alone, which openssl's default S/MIME purpose rejects. The check now passes
  `-purpose any` and still verifies the chain (c-clients C14). The test (`test/examples-clients.test.ts`) signs with a
  root → intermediate → serverAuth leaf chain and verifies against the root alone; another root fails.
- `npm run dev:clients` + `node examples/clients/check.ts` (Tailscale): 11/11.

## Open

- `--local` with macOS `/usr/bin/openssl` (LibreSSL): the profile check fails, before and after this change, with
  `unable to get local issuer certificate`: the self-signed certificate (keyUsage digitalSignature, CA:false) is not
  accepted as its own CA. OpenSSL 3+ passes. A fix would have `dev:clients --local` issue a local CA and a leaf.
