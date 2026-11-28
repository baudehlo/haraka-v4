import { types } from 'node:util'

import type { Logger } from '../log.ts'
import type { PluginResults, ResultEntry, ResultInput, ResultStore } from '../state.ts'

const APPEND = ['msg', 'pass', 'fail', 'skip', 'err'] as const
const OPTIONS = new Set<string>([...APPEND, 'hide', 'order', 'emit', 'human', 'human_html'])
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype'])

type Entry = Record<string, unknown> & {
  pass: unknown[]
  fail: unknown[]
  skip: unknown[]
  err: unknown[]
  msg: unknown[]
}

const unpack = (v: unknown): unknown => (types.isNativeError(v) ? v.message : v)
function append(list: unknown[], v: unknown): unknown[] {
  if (Array.isArray(v)) return list.concat(v)
  list.push(v)
  return list
}

/**
 * The haraka-results store (02 §5.3): `pass`/`fail`/`skip`/`err`/`msg` append, other keys overwrite. Check findings
 * are top-level keys of the check's entry (decisions-needed #19). `emit` logs the collated line once at info; an
 * `err` always logs at error.
 */
class Results implements ResultStore {
  readonly #store = new Map<string, Entry>()
  readonly #log: Logger

  constructor(log: Logger) {
    this.#log = log
  }

  #entry(plugin: string): Entry {
    let entry = this.#store.get(plugin)
    if (entry === undefined) {
      entry = { pass: [], fail: [], skip: [], err: [], msg: [] }
      this.#store.set(plugin, entry)
    }
    return entry
  }

  add(plugin: string, input: ResultInput): void {
    const entry = this.#entry(plugin)
    for (const key of APPEND) {
      const v = input[key]
      if (v !== undefined) entry[key] = append(entry[key], key === 'err' ? unpack(v) : v)
    }
    for (const [key, v] of Object.entries(input)) {
      if (OPTIONS.has(key) || UNSAFE.has(key) || v === undefined) continue
      entry[key] = v
    }
    if (input.emit === true) this.#log.info(`${plugin}: ${this.collate(plugin)}`)
    if (input.err !== undefined) this.#log.error(`${plugin}: ${String(unpack(input.err))}`)
  }

  incr(plugin: string, counters: Readonly<Record<string, number>>): void {
    const entry = this.#entry(plugin)
    for (const [key, by] of Object.entries(counters)) {
      if (UNSAFE.has(key)) continue
      const now = Number(entry[key])
      entry[key] = (Number.isNaN(now) ? 0 : now) + by
    }
  }

  push(plugin: string, values: Readonly<Record<string, unknown>>): void {
    const entry = this.#entry(plugin)
    for (const [key, v] of Object.entries(values)) {
      if (UNSAFE.has(key)) continue
      entry[key] = append(Array.isArray(entry[key]) ? (entry[key] as unknown[]) : [], v)
    }
  }

  get(plugin: string): ResultEntry | undefined {
    return this.#store.get(plugin) as ResultEntry | undefined
  }

  has(plugin: string, list: string, search: string | RegExp): boolean {
    const stored = this.#store.get(plugin)?.[list]
    const hit = (item: unknown) => (typeof search === 'string' ? item === search : search.test(String(item)))
    if (Array.isArray(stored)) return stored.some(hit)
    return typeof stored === 'string' && hit(stored)
  }

  collate(plugin: string): string {
    const entry = this.#store.get(plugin)
    if (entry === undefined) return ''
    const out: string[] = []
    for (const [key, v] of Object.entries(entry)) {
      if (OPTIONS.has(key) || key.startsWith('_') || (typeof v === 'object' && !Array.isArray(v))) continue
      if (Array.isArray(v) && v.length === 0) continue
      out.push(`${key}: ${String(v)}`)
    }
    for (const key of APPEND) if (entry[key].length) out.push(`${key}:${entry[key].join(', ')}`)
    return out.join(', ')
  }
}

export function createResultStore(log: Logger): ResultStore {
  return new Results(log)
}

/** `ctx.results`: the store with the calling plugin bound. */
export function bindResults(store: ResultStore, plugin: string): PluginResults {
  return {
    add: (input) => store.add(plugin, input),
    incr: (counters) => store.incr(plugin, counters),
    push: (values) => store.push(plugin, values),
    get: () => store.get(plugin),
    has: (list, search) => store.has(plugin, list, search),
    of: (other) => store.get(other),
  }
}
