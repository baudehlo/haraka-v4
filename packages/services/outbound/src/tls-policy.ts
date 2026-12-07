import type { MxHost, TlsPolicy, TlsPolicyMode } from '@haraka/queue'
import { mxMatches, type StsPolicy } from './mta-sts.ts'

export interface TlsSettings {
  /** The floor for every destination. */
  readonly mode: 'none' | 'opportunistic' | 'required' | 'verify'
  /** Domains that always get `verify` (v3 `force_tls_hosts`). */
  readonly verifyDomains: readonly string[]
  /** Domains that get no STARTTLS (v3 `no_tls_hosts`), unless MTA-STS or REQUIRETLS demand it. */
  readonly noTlsDomains: readonly string[]
  readonly mtaSts: boolean
  /** DANE (RFC 7672) through a validating resolver; the transport applies it per MX host. */
  readonly dane?: boolean
  readonly minVersion?: 'TLSv1.2' | 'TLSv1.3'
}

const RANK: Record<TlsPolicyMode, number> = { none: 0, opportunistic: 1, required: 2, verify: 3, 'mta-sts': 4, dane: 5 }

/**
 * The per-message TLS policy before the `tls_policy` hook (06 M9): the strictest of the operator setting, the
 * domain's MTA-STS policy and the message's REQUIRETLS. An MTA-STS `testing` policy never blocks delivery, so it only
 * replaces a mode with cleartext fallback and keeps that fallback.
 */
export function basePolicy(
  domain: string,
  settings: TlsSettings,
  stsPolicy: StsPolicy | null,
  requireTls: boolean,
  tlsRequiredNo = false,
): TlsPolicy {
  // RFC 8689 §5: `TLS-Required: No` asks to ignore the recipient domain's TLS policies; REQUIRETLS overrides it
  const sts = tlsRequiredNo && !requireTls ? null : stsPolicy
  const d = domain.toLowerCase()
  let mode: TlsPolicyMode = settings.verifyDomains.includes(d)
    ? 'verify'
    : settings.noTlsDomains.includes(d)
      ? 'none'
      : settings.mode
  let source = tlsRequiredNo && !requireTls ? 'tls-required:no' : 'config:outbound.ini'
  const stsActive = settings.mtaSts && sts !== null && sts.mode !== 'none'
  const enforcing = stsActive && sts.mode === 'enforce'
  if (stsActive && (enforcing || RANK[mode] < RANK.required)) {
    mode = 'mta-sts'
    source = 'mta-sts'
  }
  if (requireTls && RANK[mode] < RANK.verify) {
    mode = 'verify'
    source = 'requiretls'
  }
  return {
    mode,
    requireTls,
    source,
    ...(stsActive && {
      mtaSts: { id: sts.id, mode: sts.mode as 'enforce' | 'testing', mx: sts.mx, maxAge: sts.maxAge },
    }),
    ...(settings.minVersion && { minVersion: settings.minVersion }),
    fallbackToCleartext: !requireTls && (mode === 'opportunistic' || (mode === 'mta-sts' && !enforcing)),
  }
}

/**
 * `policy` made at least `mode` (v3 `todo.force_tls`): a mode that may fall back to cleartext gives way to a mandatory
 * one, which then allows no fallback.
 */
export function raiseTls(policy: TlsPolicy, mode: 'required' | 'verify', source: string): TlsPolicy {
  if (!policy.fallbackToCleartext && RANK[policy.mode] >= RANK[mode]) return policy
  return { ...policy, mode, source, fallbackToCleartext: false }
}

/** RFC 8461 §4.1/§5: under `enforce`, MX hosts the policy does not list are not tried; under `testing`, all are. */
export function filterMx(
  policy: TlsPolicy,
  hosts: readonly MxHost[],
): { readonly hosts: readonly MxHost[]; readonly unlisted: readonly string[] } {
  const sts = policy.mtaSts
  if (!sts) return { hosts, unlisted: [] }
  const unlisted = hosts.filter((h) => !mxMatches(sts.mx, h.exchange)).map((h) => h.exchange)
  if (sts.mode !== 'enforce') return { hosts, unlisted }
  return { hosts: hosts.filter((h) => mxMatches(sts.mx, h.exchange)), unlisted }
}
