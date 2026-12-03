import fs from 'node:fs'
import path from 'node:path'

/** One haraka-config module instance: the parts of its `Config` the memo uses. */
interface ConfigLike {
  get(...args: unknown[]): unknown
  stop_watching?(name: string): void
  arrange_args(args: unknown[]): [string, string, unknown, { readonly no_watch?: boolean } | undefined]
  readonly root_path: string
  readonly overrides_path?: string
}

interface WatchedEntry {
  readonly names: Set<string>
  readonly keys: Set<string>
  readonly dirs: readonly string[]
  readonly memo: Map<string, { readonly present: string; readonly value: unknown }>
}

const patched = new WeakSet<object>()
const watched = new Map<ConfigLike, WatchedEntry>()

const underDir = (candidate: string, prefix: string): boolean =>
  candidate === prefix || candidate.startsWith(`${prefix}${path.sep}`)

/**
 * Stops haraka-config file/directory watchers registered through `memoizeConfigReads`. When `dir` is given, only
 * configs rooted or overridden inside `dir` are stopped so sibling servers keep their watchers.
 */
export function stopLegacyConfigWatchers(dir?: string): void {
  const prefix = dir === undefined ? null : path.resolve(dir)
  for (const [cfg, entry] of [...watched]) {
    if (prefix !== null && !entry.dirs.some((d) => underDir(d, prefix))) continue
    for (const name of entry.names) cfg.stop_watching?.(name)
    for (const key of entry.keys) entry.memo.delete(key)
    watched.delete(cfg)
  }
}

/** What haraka-config's get() hands out: a copy of plain data, so a caller may change it. */
export function copyConfig(v: unknown): unknown {
  if (Buffer.isBuffer(v)) return Buffer.from(v)
  if (Array.isArray(v)) return v.map(copyConfig)
  if (v === null || typeof v !== 'object') return v
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return v
  const out = Object.create(proto) as Record<string, unknown>
  for (const k of Object.keys(v)) out[k] = copyConfig((v as Record<string, unknown>)[k])
  return out
}

/**
 * Keeps haraka-config's get() results in memory. For a missing file haraka-config re-arms its watcher on every call
 * (`statSync` of the file and its directory), and v3 plugins (`rcpt_to.host_list_base` per MAIL) and haraka-results
 * (per transaction) call get() on the hot path: a third of v4's CPU per message in the bench (docs/p-perf; research 05
 * §3.2). A result is served from memory while its files exist or not as before (one `existsSync` each, so a file
 * created now is read now, as in v3) and until haraka-config reloads it (its watcher calls the callback registered
 * here). Patches the module's `Config` prototype once, so `module_config()` instances are covered too. JSON/HJSON
 * (YAML fallback) and HARAKA_JS_CONFIG lookups pass through.
 */
export function memoizeConfigReads(config: object): void {
  const proto = Object.getPrototypeOf(config) as ConfigLike
  if (patched.has(proto)) return
  patched.add(proto)
  const get = proto.get
  const memo = new Map<string, { readonly present: string; readonly value: unknown }>()
  proto.get = function (this: ConfigLike, ...args: unknown[]) {
    const [name, type, cb, options] = this.arrange_args([...args])
    const dirs = [this.root_path, this.overrides_path]
      .filter((d): d is string => d !== undefined)
      .map((d) => path.resolve(d))
    const track = (key?: string) => {
      let entry = watched.get(this)
      if (entry === undefined) {
        entry = { names: new Set(), keys: new Set(), dirs, memo }
        watched.set(this, entry)
      }
      entry.names.add(name)
      if (key !== undefined) entry.keys.add(key)
    }
    if (
      options?.no_watch ||
      /\.h?json$/.test(name) ||
      process.env.HARAKA_JS_CONFIG ||
      process.env.WITHOUT_CONFIG_CACHE
    ) {
      if (!options?.no_watch) track()
      return get.apply(this, args)
    }
    const files = dirs.map((d) => path.resolve(d, name))
    const present = files.map((f) => (fs.existsSync(f) ? '1' : '0')).join('')
    const key = `${files.join('\0')}\0${type}\0${options ? JSON.stringify(options) : ''}`
    const hit = memo.get(key)
    if (typeof cb !== 'function' && hit?.present === present) return copyConfig(hit.value)
    const reloaded = (...r: unknown[]) => {
      memo.delete(key)
      if (typeof cb === 'function') return cb(...r)
    }
    track(key)
    const value = get.call(this, name, type, reloaded, options)
    memo.set(key, { present, value })
    return copyConfig(value)
  }
}
