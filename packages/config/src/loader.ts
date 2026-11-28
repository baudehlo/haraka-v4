import fs, { type FSWatcher } from 'node:fs'
import path from 'node:path'

import type { Logger, StandardSchemaIssue } from '@haraka/core'
import { formatOf, parse } from './formats.ts'
import type { ResolvedRef, ValueSource } from './refs.ts'
import {
  changedPaths,
  deepFreeze,
  type Env,
  type FieldInfo,
  fieldsOf,
  getPath,
  leavesOf,
  merge,
  resolveRefs,
  setPath,
  sourcesOf,
} from './resolve.ts'
import type { ConfigSchema } from './schema.ts'
import {
  ConfigError,
  type ConfigErrorCode,
  type ConfigFormat,
  type ConfigHandle,
  type ConfigIssue,
  type ConfigLoader,
  type ConfigSnapshot,
  type ConfigSourceSpec,
  type LoadOptions,
  type ReloadResult,
} from './snapshot.ts'

/** Test and embedding seams: the environment and the clock, injected instead of read from globals. */
export interface LoaderSeams {
  readonly env?: Env
  readonly now?: () => number
}

type Built =
  | {
      readonly ok: true
      readonly value: unknown
      readonly sources: ReadonlyMap<string, ValueSource>
      readonly refs: readonly ResolvedRef[]
    }
  | { readonly ok: false; readonly code: ConfigErrorCode; readonly issues: readonly ConfigIssue[] }

class Handle<T> implements ConfigHandle<T> {
  snapshot: ConfigSnapshot<T>
  readonly subscribers = new Set<(next: ConfigSnapshot<T>, prev: ConfigSnapshot<T>) => void>()

  constructor(snapshot: ConfigSnapshot<T>) {
    this.snapshot = snapshot
  }

  current(): ConfigSnapshot<T> {
    return this.snapshot
  }

  subscribe(onSwap: (next: ConfigSnapshot<T>, prev: ConfigSnapshot<T>) => void): () => void {
    this.subscribers.add(onSwap)
    return () => this.subscribers.delete(onSwap)
  }
}

interface Loaded {
  readonly file: string
  readonly schema: ConfigSchema<unknown>
  readonly opts: LoadOptions
  readonly handle: Handle<unknown>
}

const issuePath = (issue: StandardSchemaIssue): string[] =>
  (issue.path ?? []).map((p) => String(typeof p === 'object' ? p.key : p))

/**
 * The config loader (00 §3.2.5, §9.5). A load reads the file (the install's config dir over the plugin's own
 * defaults), resolves `${env:…}`/`${file:…}` refs, applies `HARAKA_*` env overrides, validates with the schema and
 * freezes the result into a snapshot. Reads are property accesses on the snapshot; only reload touches the disk. A
 * reload that fails parsing, refs or validation keeps the old snapshot (`kept-old`).
 */
class Loader implements ConfigLoader {
  readonly #source: ConfigSourceSpec
  readonly #log: Logger
  readonly #env: Env
  readonly #now: () => number
  readonly #loaded = new Map<string, Loaded[]>()
  readonly #raw = new Map<string, unknown>()
  readonly #watchers = new Map<string, FSWatcher>()
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Files watched through a `${file:…}` ref, mapped to the config files that read them. */
  readonly #refTargets = new Map<string, Set<string>>()

  constructor(source: ConfigSourceSpec, log: Logger, seams: LoaderSeams) {
    this.#source = source
    this.#log = log.child({ scope: 'config', origin: 'config' })
    this.#env = seams.env ?? process.env
    this.#now = seams.now ?? Date.now
    if (source.kind === 'directory' && source.watch) this.#watch(source.dir)
  }

  #read(
    file: string,
    format: ConfigFormat,
    opts: LoadOptions,
  ): { value: unknown; issues: ConfigIssue[]; found: boolean } {
    const source = this.#source
    if (source.kind === 'objects') {
      const value = source.objects[file.replace(/\.[^.]+$/, '')]
      return { value, issues: [], found: value !== undefined }
    }
    const issues: ConfigIssue[] = []
    let value: unknown
    let found = false
    for (const dir of [opts.defaultsDir, source.dir]) {
      if (dir === undefined) continue
      let bytes: Buffer
      try {
        bytes = fs.readFileSync(path.join(dir, file))
      } catch {
        continue
      }
      found = true
      const parsed = parse(file, format, bytes)
      issues.push(...parsed.issues)
      value = merge(value, parsed.value)
    }
    return { value, issues, found }
  }

  async #build(file: string, schema: ConfigSchema<unknown>, opts: LoadOptions): Promise<Built> {
    const format = opts.format ?? formatOf(file)
    const read = this.#read(file, format, opts)
    if (!read.found && opts.optional === false) {
      return { ok: false, code: 'CONFIG_NOT_FOUND', issues: [{ file, path: [], message: 'file not found' }] }
    }
    if (read.issues.length) return { ok: false, code: 'CONFIG_PARSE', issues: read.issues }
    const refs: ResolvedRef[] = []
    const refIssues: ConfigIssue[] = []
    const given = resolveRefs(read.value, {
      file,
      env: this.#env,
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      refs,
      issues: refIssues,
    })
    if (refIssues.length) return { ok: false, code: 'CONFIG_REF_UNRESOLVED', issues: refIssues }
    const withEnv = this.#applyEnv(file, schema, given)
    const result = await schema['~standard'].validate(withEnv.value)
    if (result.issues) {
      return {
        ok: false,
        code: 'CONFIG_INVALID',
        issues: result.issues.map((i) => ({ file, path: issuePath(i), message: i.message })),
      }
    }
    const value = deepFreeze(result.value)
    const origin: ValueSource = this.#source.kind === 'objects' ? 'object' : 'file'
    return { ok: true, value, sources: sourcesOf(value, given, withEnv.paths, origin), refs }
  }

  #envEnabled(): boolean {
    return this.#source.kind === 'directory' || this.#source.env
  }

  #applyEnv(file: string, schema: ConfigSchema<unknown>, given: unknown): { value: unknown; paths: Set<string> } {
    const paths = new Set<string>()
    if (!this.#envEnabled()) return { value: given, paths }
    const fields: FieldInfo[] = schema.shape === undefined ? leavesOf(file, given) : fieldsOf(file, schema.shape)
    let value = given
    for (const field of fields) {
      const v = this.#env[field.env]
      if (v === undefined) continue
      if (paths.size === 0) value = merge({}, given)
      setPath(value as Record<string, unknown>, field.path, v)
      paths.add(field.path.join('.'))
    }
    return { value, paths }
  }

  #snapshot(file: string, built: Built & { ok: true }, version: number): ConfigSnapshot<unknown> {
    return {
      name: file,
      value: built.value as Readonly<unknown>,
      version,
      loadedAt: this.#now(),
      sources: built.sources,
      refs: built.refs,
    }
  }

  async load<T>(file: string, schema: ConfigSchema<T>, opts: LoadOptions = {}): Promise<ConfigHandle<T>> {
    const built = await this.#build(file, schema as ConfigSchema<unknown>, opts)
    if (!built.ok)
      throw new ConfigError(built.code, `${file}: ${built.issues.map((i) => i.message).join('; ')}`, built.issues)
    const handle = new Handle(this.#snapshot(file, built, 1))
    const list = this.#loaded.get(file) ?? []
    list.push({ file, schema: schema as ConfigSchema<unknown>, opts, handle })
    this.#loaded.set(file, list)
    this.#watchRefs(file, built.refs)
    return handle as unknown as ConfigHandle<T>
  }

  async raw(file: string, format: ConfigFormat): Promise<unknown> {
    const key = `${format}:${file}`
    if (this.#raw.has(key)) return this.#raw.get(key)
    const read = this.#read(file, format, {})
    if (read.issues.length) {
      throw new ConfigError('CONFIG_PARSE', `${file}: ${read.issues.map((i) => i.message).join('; ')}`, read.issues)
    }
    this.#raw.set(key, read.value)
    return read.value
  }

  async reload(file?: string): Promise<readonly ReloadResult<unknown>[]> {
    for (const key of [...this.#raw.keys()]) if (file === undefined || key.endsWith(`:${file}`)) this.#raw.delete(key)
    const targets = file === undefined ? [...this.#loaded.values()].flat() : (this.#loaded.get(file) ?? [])
    const out: ReloadResult<unknown>[] = []
    for (const loaded of targets) out.push(await this.#reloadOne(loaded))
    return out
  }

  async #reloadOne(loaded: Loaded): Promise<ReloadResult<unknown>> {
    const { file, schema, opts, handle } = loaded
    const prev = handle.snapshot
    const built = await this.#build(file, schema, opts)
    if (!built.ok) {
      for (const issue of built.issues) {
        this.#log.error(
          `${file}: ${[issue.path.join('.'), issue.message].filter(Boolean).join(': ')}; keeping the old config`,
        )
      }
      return { status: 'kept-old', snapshot: prev, issues: built.issues }
    }
    const changed = changedPaths(prev.value, built.value)
    if (changed.length === 0) return { status: 'unchanged', snapshot: prev }
    const restart = new Set(
      schema.shape === undefined
        ? []
        : fieldsOf(file, schema.shape)
            .filter((f) => f.restart)
            .map((f) => f.path.join('.')),
    )
    const needRestart = changed.filter((p) => restart.has(p))
    if (needRestart.length) this.#log.warn(`${file}: ${needRestart.join(', ')} change on restart`)
    if (needRestart.length === changed.length)
      return { status: 'restart-required', snapshot: prev, fields: needRestart }
    let value = built.value
    if (needRestart.length) {
      value = structuredClone(value)
      for (const p of needRestart)
        setPath(value as Record<string, unknown>, p.split('.'), getPath(prev.value, p.split('.')))
      deepFreeze(value)
    }
    const next = this.#snapshot(file, { ...built, value }, prev.version + 1)
    handle.snapshot = next
    this.#watchRefs(file, built.refs)
    for (const fn of handle.subscribers) fn(next, prev)
    const applied = changed.filter((p) => !restart.has(p))
    this.#log.info(`${file}: reloaded (${applied.join(', ')})`)
    return { status: 'swapped', snapshot: next, changed: applied }
  }

  #watch(dir: string): void {
    if (this.#watchers.has(dir)) return
    try {
      const watcher = fs.watch(dir, (_event, name) => {
        if (name !== null) this.#changed(path.join(dir, name))
      })
      this.#watchers.set(dir, watcher)
    } catch (err) {
      this.#log.warn(`cannot watch ${dir}: ${(err as Error).message}`)
    }
  }

  #watchRefs(file: string, refs: readonly ResolvedRef[]): void {
    if (this.#source.kind !== 'directory' || !this.#source.watch) return
    for (const ref of refs) {
      if (!ref.watched) continue
      const target = path.resolve(ref.target)
      const owners = this.#refTargets.get(target) ?? new Set()
      owners.add(file)
      this.#refTargets.set(target, owners)
      this.#watch(path.dirname(target))
    }
  }

  /** One reload per file per debounce window: editors write a file in several steps. */
  #changed(full: string): void {
    const source = this.#source as Extract<ConfigSourceSpec, { kind: 'directory' }>
    const files = new Set(this.#refTargets.get(full) ?? [])
    if (path.dirname(full) === path.resolve(source.dir)) files.add(path.basename(full))
    for (const file of files) {
      if (!this.#loaded.has(file) && ![...this.#raw.keys()].some((k) => k.endsWith(`:${file}`))) continue
      clearTimeout(this.#timers.get(file))
      this.#timers.set(
        file,
        setTimeout(() => {
          this.#timers.delete(file)
          void this.reload(file)
        }, source.debounceMs ?? 50),
      )
    }
  }

  async close(): Promise<void> {
    for (const w of this.#watchers.values()) w.close()
    this.#watchers.clear()
    for (const t of this.#timers.values()) clearTimeout(t)
    this.#timers.clear()
  }
}

export function createConfigLoader(source: ConfigSourceSpec, log: Logger, seams: LoaderSeams = {}): ConfigLoader {
  return new Loader(source, log, seams)
}
