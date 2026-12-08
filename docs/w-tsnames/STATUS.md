# w-tsnames STATUS

Matt's decision: no real Tailscale name or address in the current tree (history unchanged).

## Done

- `examples/clients/config` holds placeholders. `npm run dev:clients` (and `check.ts`) take this Mac's name and
  addresses from `HARAKA_CLIENTS_HOST`/`HARAKA_CLIENTS_ADDRS` or the ignored `examples/clients/local.env`, write
  `.work/clients/config` with them, and stop with a hint from `tailscale status` when neither is set (c-clients C13).
  `--local` needs neither. Guide: `docs/guide/real-clients.md` (Start).
- `haraka config check` resolved plugins without the built-in ones, so it failed on every config listing `spf`,
  `dkim`, `dkim_sign` or `imip` (each quickstart install, both examples). It now passes them as boot does.
- Tests: `test/examples-clients.test.ts` (settings precedence, the missing-settings message, the generated tailnet
  config passes `haraka config check`, the local config binds loopback); `packages/kernel/haraka/test/cli.test.ts`.
- Run by hand on Tailscale with Matt's `local.env`: 9/11 checks pass; Mailpit (Docker not running) and the Apple
  profile `openssl smime -verify` ("unsupported certificate purpose" for the Let's Encrypt certificate; signing code
  unchanged) fail.

## Not changed

- `${env:…}` refs and `HARAKA_*` overrides do not apply to `me` or `[listener:*]` sections (read with `loader.raw`).
