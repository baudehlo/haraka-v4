# w-dkimkeys STATUS

Branch `w-dkimkeys`. One DKIM key store for the suite: bounces and other server-made mail are DKIM-signed.

## Done

- `@haraka/onboard/dkim` service (`config/services`, before `deliver` and `outbound`; quickstart and the examples
  list it): provides `dkimKeyStoreRef` from onboard's `DkimKeyDirectory`, so `dkim_sign`, DSNs and TLS reports,
  deliver's ARC sealer and onboard share one directory; an activated key signs the next message (N39).
- DSNs sign with the key of `outbound.ini main.me`, else of its nearest parent domain with keys (N39); outbound warns
  at boot without a key store.
- One active key per algorithm: RSA and Ed25519 sign side by side (N38).
- Rotation: generate (pending) → publish → activate (refused until the record resolves) → the old key is retired
  and kept, record required, delete refused, for `onboard.ini [dkim] retire_after` (7d) (N40). The admin UI shows
  "kept until" and hides Delete meanwhile.

## Prior art (Stalwart public docs only: stalw.art/docs/mta/authentication/dkim/ and .../dkim/rotation/)

- Adopted: at most one active key per algorithm, RSA + Ed25519 both signing; a new key becomes active only once its
  record is visible in DNS; the replaced key's record stays for `retireAfter`, default 7 days.
- Not adopted: scheduled rotation (`rotateAfter`) and automatic record removal (they need DNS provider updates v4
  lacks; Stalwart also does not rotate without them); `deleteAfter`; a per-message-kind signing-domain setting
  (v4 derives the DSN signing domain from `me`).

## Checks

- `packages/kernel/bundle/test/quickstart.test.ts`: a bounce from a quickstart install verifies with mailauth
  against the published records; after a rotation the new bounce and the old one both verify.
- Admin UI e2e `e2e/domains.spec.ts` passes (not part of `npm run ci`).

## Operator note

- Existing installs (e.g. mail.baudehlo.com): add `@haraka/onboard/dkim` after `@haraka/auth` in `config/services`
  to sign bounces.
