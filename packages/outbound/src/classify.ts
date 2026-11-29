import type { EnhancedStatus, Reply } from '@haraka/core'

/**
 * Why an attempt for a recipient did not succeed. Locally made replies carry enhanced codes that say which class
 * they are (4.4.1 connection, 4.4.3 DNS, 4.4.2 timeout, 4.7.x TLS), so the class can always be read from the reply.
 */
export type FailureClass =
  | 'permanent'
  | 'transient'
  | 'throttle'
  | 'greylist'
  | 'connection'
  | 'dns'
  | 'timeout'
  | 'tls'
  | 'protocol'

export interface ClassRule {
  readonly class: FailureClass
  readonly code?: RegExp
  readonly enhanced?: RegExp
  readonly text?: RegExp
}

/** First match wins; checked only for 4xx replies (5xx is always `permanent`). Shipped as data so it can be replaced. */
export const defaultClassRules: readonly ClassRule[] = [
  { class: 'greylist', text: /gr[ae]y-?list|try again in \d+ ?(?:s|sec|m|min)|greylisting in action/i },
  { class: 'throttle', code: /^421$/ },
  { class: 'throttle', enhanced: /^4\.7\.(?:0|28)$/ },
  { class: 'throttle', text: /rate.?limit|too many (?:connections|messages|recipients)|throttl|temporarily deferred/i },
  { class: 'dns', enhanced: /^4\.4\.3$/ },
  { class: 'connection', enhanced: /^4\.4\.[16]$/ },
  { class: 'timeout', enhanced: /^4\.4\.2$/ },
  { class: 'tls', enhanced: /^4\.7\.(?:5|10|30)$/ },
  { class: 'protocol', enhanced: /^4\.5\.0$/ },
]

export function classify(reply: Reply, rules: readonly ClassRule[] = defaultClassRules): FailureClass {
  if (reply.code >= 500) return 'permanent'
  const code = String(reply.code)
  const enhanced = reply.enhanced ?? ''
  const text = reply.lines.join(' ')
  for (const rule of rules) {
    if (rule.code && !rule.code.test(code)) continue
    if (rule.enhanced && !rule.enhanced.test(enhanced)) continue
    if (rule.text && !rule.text.test(text)) continue
    return rule.class
  }
  return 'transient'
}

/** Seconds of delay a class needs at least, whatever the schedule says (a greylist rarely passes within 5 minutes). */
export const classMinimumMs: Readonly<Partial<Record<FailureClass, number>>> = {
  greylist: 5 * 60_000,
  throttle: 10 * 60_000,
}

export interface RetryPlan {
  /** Null: the schedule is used up; the recipients bounce. */
  readonly nextAttemptAt: number | null
}

/**
 * The next attempt after attempt `attempt` (1-based) failed with `cls`. The schedule gives one delay per attempt; past
 * its end, or past `maxAgeMs` since queueing, the message bounces (WP0 `OutboundOptions.retrySchedule`). Delays get
 * ±10% jitter so a destination's deferred items do not all retry at once.
 */
export function planRetry(opts: {
  readonly attempt: number
  readonly cls: FailureClass
  readonly scheduleMs: readonly number[]
  readonly queuedAt: number
  readonly maxAgeMs: number
  readonly now: number
  readonly random?: () => number
}): RetryPlan {
  const base = opts.scheduleMs[opts.attempt - 1]
  if (base === undefined) return { nextAttemptAt: null }
  const jitter = 1 + ((opts.random ?? Math.random)() * 0.2 - 0.1)
  const delay = Math.max(Math.round(base * jitter), classMinimumMs[opts.cls] ?? 0)
  const next = opts.now + delay
  if (next - opts.queuedAt > opts.maxAgeMs) return { nextAttemptAt: null }
  return { nextAttemptAt: next }
}

/** `1m, 5m*2, 1h` → ms per attempt; `*n` repeats a delay. */
export function parseSchedule(items: readonly string[], parseDuration: (text: string) => number): number[] {
  const out: number[] = []
  for (const item of items) {
    const [delay = '', times = '1'] = item.trim().split('*')
    const ms = parseDuration(delay.trim())
    const n = Number(times)
    if (!Number.isInteger(n) || n < 1 || !Number.isFinite(ms) || ms < 0) {
      throw new Error(`bad retry schedule entry '${item}'`)
    }
    for (let i = 0; i < n; i++) out.push(ms)
  }
  return out
}

/** `30s`, `5m`, `2h`, `1d`, `250ms` or bare seconds, in ms. */
export function parseDuration(text: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/.exec(text.trim())
  if (!m) return Number.NaN
  const n = Number(m[1])
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] ?? 's'] as number
  return n * unit
}

/** A failure DSN reports a 5.x.x status; a temporary code that ran out of retries keeps its subject and detail. */
export const permanentStatus = (status: EnhancedStatus | undefined, fallback: EnhancedStatus): EnhancedStatus =>
  status ? (`5${status.slice(1)}` as EnhancedStatus) : fallback
