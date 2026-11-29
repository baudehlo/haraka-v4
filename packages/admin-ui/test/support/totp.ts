import { base32Decode, hotp, totpStep } from '@haraka/auth'

/** The RFC 6238 code an authenticator app would show for this base32 secret, `offset` steps from now. */
export function totpNow(secret: string, offset = 0): string {
  return hotp(base32Decode(secret) as Uint8Array, totpStep(Date.now()) + offset)
}
