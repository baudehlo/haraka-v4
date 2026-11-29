import { createPublicKey, generateKeyPairSync, type KeyObject, randomBytes, X509Certificate } from 'node:crypto'
import {
  bitString,
  boolean,
  commonNameDn,
  contextConstructed,
  integer,
  OID,
  octetString,
  oid,
  sequence,
  signatureAlgorithm,
  signDer,
  subjectAltNameExtension,
  time,
} from '../../../packages/onboard/src/acme/index.ts'

export const toPem = (der: Uint8Array, label = 'CERTIFICATE'): string =>
  `-----BEGIN ${label}-----\n${(
    Buffer.from(der)
      .toString('base64')
      .match(/.{1,64}/g) ?? []
  ).join('\n')}\n-----END ${label}-----\n`

export interface TestCa {
  readonly key: KeyObject
  readonly certificate: X509Certificate
  readonly pem: string
  /** A leaf for `names` over `subjectKey`, valid from `notBefore` to `notAfter` (ms). */
  issue(subjectKey: KeyObject, names: readonly string[], notBefore: number, notAfter: number): string
}

/** RFC 5280 §4.1: TBSCertificate, signed by `issuerKey`. */
function certificate(o: {
  issuerKey: KeyObject
  issuer: Uint8Array
  subject: Uint8Array
  subjectKey: KeyObject
  notBefore: number
  notAfter: number
  extensions: readonly Uint8Array[]
}): Uint8Array {
  const serial = randomBytes(16)
  serial[0] = (serial[0] as number) & 0x7f
  const alg = signatureAlgorithm(o.issuerKey)
  const tbs = sequence(
    contextConstructed(0, integer(2)),
    integer(serial),
    alg,
    o.issuer,
    sequence(time(o.notBefore), time(o.notAfter)),
    o.subject,
    (o.subjectKey.type === 'public' ? o.subjectKey : createPublicKey(o.subjectKey)).export({
      type: 'spki',
      format: 'der',
    }),
    contextConstructed(3, sequence(...o.extensions)),
  )
  return sequence(tbs, alg, bitString(signDer(o.issuerKey, tbs)))
}

/** RFC 5280 §4.2.1.9: critical, cA TRUE. */
const caConstraints = sequence(oid(OID.basicConstraints), boolean(true), octetString(sequence(boolean(true))))

export function createTestCa(name = 'Fake ACME Test CA', now = Date.now()): TestCa {
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
  const dn = commonNameDn(name)
  const der = certificate({
    issuerKey: key,
    issuer: dn,
    subject: dn,
    subjectKey: key,
    notBefore: now - 3_600_000,
    notAfter: now + 10 * 365 * 86_400_000,
    extensions: [caConstraints],
  })
  const pem = toPem(der)
  return {
    key,
    certificate: new X509Certificate(pem),
    pem,
    issue: (subjectKey, names, notBefore, notAfter) =>
      toPem(
        certificate({
          issuerKey: key,
          issuer: dn,
          subject: commonNameDn(names[0] ?? ''),
          subjectKey,
          notBefore,
          notAfter,
          extensions: [subjectAltNameExtension(names)],
        }),
      ),
  }
}
