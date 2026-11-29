import diagnostics_channel from 'node:diagnostics_channel'
import type { Counter, DecidedBy, Gauge, Histogram, MetricLabels, Metrics, Reply } from '@haraka/core'

const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60]

const key = (labels: MetricLabels | undefined, names: readonly string[]) =>
  names.map((n) => labels?.[n] ?? '').join('\u0000')

const escapeLabel = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"')

const labelText = (names: readonly string[], values: readonly string[], extra = '') => {
  const parts = names.map((n, i) => `${n}="${escapeLabel(values[i] as string)}"`)
  if (extra) parts.push(extra)
  return parts.length ? `{${parts.join(',')}}` : ''
}

interface Family {
  readonly name: string
  readonly help: string
  readonly type: 'counter' | 'gauge' | 'histogram'
  readonly labels: readonly string[]
  render(): string
}

class CounterFamily implements Family, Counter, Gauge {
  readonly type: 'counter' | 'gauge'
  readonly values = new Map<string, number>()
  readonly name: string
  readonly help: string
  readonly labels: readonly string[]
  constructor(name: string, help: string, labels: readonly string[], type: 'counter' | 'gauge') {
    this.name = name
    this.help = help
    this.labels = labels
    this.type = type
  }
  inc(labels?: MetricLabels, by = 1): void {
    const k = key(labels, this.labels)
    this.values.set(k, (this.values.get(k) ?? 0) + by)
  }
  dec(labels?: MetricLabels, by = 1): void {
    this.inc(labels, -by)
  }
  set(value: number, labels?: MetricLabels): void {
    this.values.set(key(labels, this.labels), value)
  }
  render(): string {
    let out = ''
    for (const [k, v] of this.values) out += `${this.name}${labelText(this.labels, k.split('\u0000'))} ${v}\n`
    if (this.values.size === 0 && this.labels.length === 0) out += `${this.name} 0\n`
    return out
  }
}

class HistogramFamily implements Family, Histogram {
  readonly type = 'histogram' as const
  readonly series = new Map<string, { counts: number[]; sum: number; count: number }>()
  readonly name: string
  readonly help: string
  readonly labels: readonly string[]
  readonly buckets: readonly number[]
  constructor(name: string, help: string, buckets: readonly number[], labels: readonly string[]) {
    this.name = name
    this.help = help
    this.buckets = buckets
    this.labels = labels
  }
  observe(value: number, labels?: MetricLabels): void {
    const k = key(labels, this.labels)
    let s = this.series.get(k)
    if (s === undefined) {
      s = { counts: this.buckets.map(() => 0), sum: 0, count: 0 }
      this.series.set(k, s)
    }
    for (let i = 0; i < this.buckets.length; i++) if (value <= (this.buckets[i] as number)) (s.counts[i] as number)++
    s.sum += value
    s.count++
  }
  render(): string {
    let out = ''
    for (const [k, s] of this.series) {
      const values = k.split('\u0000')
      for (let i = 0; i < this.buckets.length; i++) {
        out += `${this.name}_bucket${labelText(this.labels, values, `le="${this.buckets[i]}"`)} ${s.counts[i]}\n`
      }
      out += `${this.name}_bucket${labelText(this.labels, values, 'le="+Inf"')} ${s.count}\n`
      out += `${this.name}_sum${labelText(this.labels, values)} ${s.sum}\n`
      out += `${this.name}_count${labelText(this.labels, values)} ${s.count}\n`
    }
    return out
  }
}

/** The `Metrics` service and its Prometheus text exposition (00 §3.2.9). Names get the `haraka_` prefix here. */
export class Registry implements Metrics {
  readonly #families = new Map<string, Family>()

  #get<F extends Family>(name: string, make: () => F): F {
    const full = `haraka_${name}`
    let f = this.#families.get(full)
    if (f === undefined) {
      f = make()
      this.#families.set(full, f)
    }
    return f as F
  }

  counter(name: string, help: string, labelNames: readonly string[] = []): Counter {
    return this.#get(name, () => new CounterFamily(`haraka_${name}`, help, labelNames, 'counter'))
  }

  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge {
    return this.#get(name, () => new CounterFamily(`haraka_${name}`, help, labelNames, 'gauge'))
  }

  histogram(name: string, help: string, buckets = DEFAULT_BUCKETS, labelNames: readonly string[] = []): Histogram {
    return this.#get(name, () => new HistogramFamily(`haraka_${name}`, help, buckets, labelNames))
  }

  render(): string {
    let out = ''
    for (const f of this.#families.values())
      out += `# HELP ${f.name} ${f.help}\n# TYPE ${f.name} ${f.type}\n${f.render()}`
    return out
  }
}

/**
 * Subscribes the server metrics to core's diagnostics channels; nothing is built when nobody subscribes (00 §3.2.9).
 * Returns the unsubscribe.
 */
export function subscribeMetrics(registry: Registry): () => void {
  const sessions = registry.counter('sessions_total', 'SMTP sessions opened')
  const active = registry.gauge('sessions_active', 'SMTP sessions open now')
  const duration = registry.histogram('session_duration_seconds', 'SMTP session length')
  const txns = registry.counter('transactions_total', 'Transactions by outcome', ['outcome'])
  const decisions = registry.counter('decisions_total', 'Decisions by plugin, hook and reason', [
    'plugin',
    'hook',
    'reason',
    'code',
  ])
  const handlers: [string, (m: unknown) => void][] = [
    [
      'haraka:session:start',
      () => {
        sessions.inc()
        active.inc()
      },
    ],
    [
      'haraka:session:end',
      (m) => {
        active.dec()
        duration.observe((m as { durationMs: number }).durationMs / 1000)
      },
    ],
    ['haraka:transaction:end', (m) => txns.inc({ outcome: (m as { outcome: string }).outcome })],
    [
      'haraka:decision',
      (m) => {
        const { decidedBy, reply } = m as { decidedBy: DecidedBy; reply?: Reply }
        decisions.inc({
          plugin: decidedBy.plugin,
          hook: decidedBy.hook,
          reason: decidedBy.reason,
          code: String(reply?.code ?? ''),
        })
      },
    ],
  ]
  for (const [name, fn] of handlers) diagnostics_channel.subscribe(name, fn)
  return () => {
    for (const [name, fn] of handlers) diagnostics_channel.unsubscribe(name, fn)
  }
}
