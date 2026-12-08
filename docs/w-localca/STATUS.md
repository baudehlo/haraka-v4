# w-localca STATUS

## Done

- **`dev:clients --local` certificate** (`localCert` in `examples/clients/lib.ts`, c-clients C15). The single
  self-signed certificate (CA:false) failed the Apple profile check with macOS `/usr/bin/openssl` (LibreSSL 3.3.6):
  `unable to get local issuer certificate`. `--local` now writes a local CA (`tls/ca.crt`, CA:true, keyCertSign) and a
  serverAuth leaf it signs; the server uses the leaf, `verifyProfile` and `trustLocalCert` trust the CA. Test:
  `test/examples-clients.test.ts` (failed with LibreSSL before the fix). An older `.work/clients-local/tls` without
  `ca.crt` is replaced on the next start.
- `npm run dev:clients -- --local` + `node examples/clients/check.ts --local` with `/usr/bin/openssl`: 11/11 (Mailpit
  on OrbStack).
