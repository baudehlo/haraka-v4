import { setTimeout as sleep } from 'node:timers/promises'
import type { Cancellable, Gauge, Logger } from '@haraka/core'
import type { CheckStatus, DoctorReport } from './doctor.ts'

export interface DnsMonitorOptions {
  /** The domains to check; a rejection skips the round and keeps the reports. */
  readonly domains: (signal: Cancellable) => Promise<readonly string[]>
  readonly check: (domain: string, signal: Cancellable) => Promise<DoctorReport>
  readonly now: () => number
  readonly intervalMs: number
  /** Each next check is the interval ± this fraction, and first checks spread over it. Default 0.1. */
  readonly jitter?: number
  readonly random?: () => number
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>
  /** Where the latest reports are kept across restarts. */
  readonly persist?: {
    load(): Promise<readonly DoctorReport[]>
    save(reports: readonly DoctorReport[]): Promise<void>
  }
  /** `haraka_dns_checks{status}`: checks in the latest reports by status, no domain label. */
  readonly gauge?: Gauge
  readonly log?: Pick<Logger, 'info' | 'warn'>
}

const STATUSES: readonly CheckStatus[] = ['ok', 'missing', 'wrong', 'warn', 'error']
const FAILING = new Set<CheckStatus>(['missing', 'wrong', 'error'])

const sleepFor = (ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }).catch(() => {})

/** Runs the DNS doctor for every hosted domain on a schedule and keeps each domain's latest report. */
export class DnsMonitor {
  readonly #o: DnsMonitorOptions
  readonly #reports = new Map<string, DoctorReport>()
  readonly #due = new Map<string, number>()

  constructor(o: DnsMonitorOptions) {
    this.#o = o
  }

  #random(): number {
    return (this.#o.random ?? Math.random)()
  }

  #next(): number {
    const jitter = this.#o.jitter ?? 0.1
    return this.#o.now() + this.#o.intervalMs * (1 - jitter + 2 * jitter * this.#random())
  }

  latest(domain: string): DoctorReport | null {
    return this.#reports.get(domain) ?? null
  }

  reports(): DoctorReport[] {
    return [...this.#reports.values()]
  }

  async load(): Promise<void> {
    for (const r of (await this.#o.persist?.load()) ?? []) this.#reports.set(r.domain, r)
    this.#count()
  }

  #count(): void {
    const counts = new Map<CheckStatus, number>(STATUSES.map((s) => [s, 0]))
    for (const r of this.#reports.values())
      for (const c of r.checks) counts.set(c.status, (counts.get(c.status) ?? 0) + 1)
    for (const [status, n] of counts) this.#o.gauge?.set(n, { status })
  }

  /**
   * Keeps `report` as the domain's latest and schedules its next check: after `recheckInMs` (a publish: the answers
   * change once resolvers' cached copies expire, one TTL), else one interval.
   */
  async record(report: DoctorReport, recheckInMs?: number): Promise<void> {
    const before = this.#reports.get(report.domain)
    this.#reports.set(report.domain, report)
    this.#due.set(report.domain, recheckInMs === undefined ? this.#next() : this.#o.now() + recheckInMs)
    const failing = report.checks.filter((c) => c.required && FAILING.has(c.status))
    if (failing.length && (before?.ok ?? true))
      this.#o.log?.warn(
        `dns: ${report.domain}: ${failing.length} required DNS check${failing.length === 1 ? '' : 's'} failing (${failing.map((c) => c.id).join(', ')})`,
      )
    else if (report.ok && before?.ok === false)
      this.#o.log?.info(`dns: ${report.domain}: every required DNS check passes`)
    this.#count()
    await this.#o.persist?.save(this.reports())
  }

  /** Checks the domains that are due, one at a time; answers the time until the next is due. */
  async tick(signal: Cancellable): Promise<number> {
    const domains = new Set(await this.#o.domains(signal))
    let dropped = false
    for (const d of [...this.#reports.keys(), ...this.#due.keys()])
      if (!domains.has(d)) {
        dropped = this.#reports.delete(d) || dropped
        this.#due.delete(d)
      }
    // first checks land in the second half of the jitter window: the persisted reports cover a restart meanwhile
    const window = this.#o.intervalMs * (this.#o.jitter ?? 0.1)
    for (const d of domains)
      if (!this.#due.has(d)) this.#due.set(d, this.#o.now() + window * (0.5 + 0.5 * this.#random()))
    for (const [domain, due] of this.#due) {
      if (due > this.#o.now()) continue
      try {
        await this.record(await this.#o.check(domain, signal))
      } catch (err) {
        this.#o.log?.warn(`dns: ${domain}: the DNS check failed: ${(err as Error).message}`)
        this.#due.set(domain, this.#next())
      }
    }
    if (dropped) {
      this.#count()
      await this.#o.persist?.save(this.reports())
    }
    const next = Math.min(...this.#due.values())
    return Number.isFinite(next) ? Math.max(next - this.#o.now(), 1000) : this.#o.intervalMs
  }

  /** Ticks until `signal` aborts; a round whose domain list fails is retried one interval later. */
  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const ms = await this.tick(signal).catch((err: Error) => {
        this.#o.log?.warn(`dns: cannot list the domains to check: ${err.message}`)
        return this.#o.intervalMs
      })
      await (this.#o.wait ?? sleepFor)(ms, signal)
    }
  }
}
