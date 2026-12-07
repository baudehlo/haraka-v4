import fs from 'node:fs'
import path from 'node:path'

import type { StandardSchemaV1 } from '@standard-schema/spec'
import { formatOf, parse } from './formats.ts'
import type { ResolvedRef, ValueSource } from './refs.ts'
import {
  changedPaths,
  cycleAt,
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
import type { Shape } from './schema.ts'
import {
  ConfigError,
  type ConfigErrorCode,
  type ConfigFormat,
  type ConfigHandle,
  type ConfigIssue,
  type ConfigLoader,
  type ConfigLogger,
  type ConfigSnapshot,
  type ConfigSourceSpec,
  type LoadOptions,
  type ReloadResult,
} from './snapshot.ts'

/** A directory watch: `onEvent` on any change in the directory, `onError` when the watch itself fails. */
export type WatchDir = (dir: string, onEvent: () => void, onError: (err: Error) => void) => { close(): void }

/**
 * Only "something in this directory changed" is used: fs.watch event names are unreliable (macOS FSEvents may give
 * none, coalesce several, or name an editor's temp file; a k8s ConfigMap update renames `..data`), so the loader
 * re-reads every file it holds from that directory and keeps the ones whose content changed.
 */
export const fsWatchDir: WatchDir = (dir, onEvent, onError) => {
  const watcher = fs.watch(dir, onEvent)
  watcher.on('error', onError)
  return watcher
}

const ARM_SETTLE_MS = 1000

/** Test and embedding seams, injected instead of read from globals. */
export interface LoaderSeams {
  readonly env?: Env
  readonly now?: () => number
  readonly watch?: WatchDir
}

/** A DSL schema carries its `shape`; any other Standard Schema has none. */
type AnySchema = StandardSchemaV1<unknown, unknown> & { readonly shape?: Shape }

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
  readonly schema: AnySchema
  readonly opts: LoadOptions
  readonly handle: Handle<unknown>
  /** Reloads of one handle run one after another, so an older read never swaps in after a newer one. */
  queue: Promise<unknown>
  /** The refs of the last good build, so a moved or removed `${file:…}` target is unwatched. */
  refs: readonly ResolvedRef[]
}

const issuePath = (issue: StandardSchemaV1.Issue): string[] =>
  (issue.path ?? []).map((p) => String(typeof p === 'object' ? p.key : p))

/**
 * The config loader (00 §3.2.5, §9.5). A load reads the file (the install's config dir over the plugin's own
 * defaults), resolves `${env:…}`/`${file:…}` refs, applies `HARAKA_*` env overrides, validates with the schema and
 * freezes the result into a snapshot. Reads are property accesses on the snapshot; only reload touches the disk. A
 * reload that fails parsing, refs or validation keeps the old snapshot (`kept-old`).
 */
class Loader implements ConfigLoader {
  readonly #source: ConfigSourceSpec
  readonly #log: ConfigLogger
  readonly #env: Env
  readonly #now: () => number
  readonly #loaded = new Map<string, Loaded[]>()
  readonly #raw = new Map<string, unknown>()
  readonly #watchDir: WatchDir
  readonly #watchers = new Map<string, { close(): void }>()
  /** One pending reload per watched directory. */
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Directories of `${file:…}` targets, mapped to the config files that read them. */
  #refDirs = new Map<string, Set<string>>()
  /** The `${file:…}` targets in each watched directory, for the poll. */
  #refPaths = new Map<string, Set<string>>()
  /** Per held path: `mtime:size:inode` at the last poll, or `missing`. */
  readonly #stats = new Map<string, string>()
  #poll: ReturnType<typeof setTimeout> | undefined
  #closed = false

  constructor(source: ConfigSourceSpec, log: ConfigLogger, seams: LoaderSeams) {
    this.#source = source
    this.#log = log.child({ scope: 'config', origin: 'config' })
    this.#env = seams.env ?? process.env
    this.#now = seams.now ?? Date.now
    this.#watchDir = seams.watch ?? fsWatchDir
    if (source.kind === 'directory' && source.watch) {
      this.#watch(path.resolve(source.dir))
      const pollMs = source.pollMs ?? 10_000
      if (pollMs > 0) this.#schedulePoll(pollMs)
    }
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
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue
        found = true
        issues.push({ file, path: [], message: `cannot read ${path.join(dir, file)}: ${(err as Error).message}` })
        continue
      }
      found = true
      const parsed = parse(file, format, bytes)
      issues.push(...parsed.issues)
      // Every walk of a load (merge, refs, env, freeze) would overflow on a cycle.
      const cycle = cycleAt(parsed.value)
      if (cycle) issues.push({ file, path: cycle, message: 'a yaml alias contains itself' })
      else value = merge(value, parsed.value)
    }
    return { value, issues, found }
  }

  async #build(file: string, schema: AnySchema, opts: LoadOptions): Promise<Built> {
    const format = opts.format ?? formatOf(file)
    const read = this.#read(file, format, opts)
    if (!read.found && opts.optional === false) {
      return { ok: false, code: 'CONFIG_NOT_FOUND', issues: [{ file, path: [], message: 'file not found' }] }
    }
    if (read.issues.length) return { ok: false, code: 'CONFIG_PARSE', issues: read.issues }
    const overrides = this.#envOverrides(file, schema, read.value)
    const envPaths = new Set(overrides.map((o) => o.path.join('.')))
    const refs: ResolvedRef[] = []
    const refIssues: ConfigIssue[] = []
    const given = resolveRefs(read.value, {
      file,
      env: this.#env,
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      refs,
      issues: refIssues,
      skip: envPaths,
    })
    if (refIssues.length) return { ok: false, code: 'CONFIG_REF_UNRESOLVED', issues: refIssues }
    const withEnv = overrides.length ? merge({}, given) : given
    for (const o of overrides) setPath(withEnv as Record<string, unknown>, o.path, o.value)
    let result: StandardSchemaV1.Result<unknown>
    try {
      result = await schema['~standard'].validate(withEnv)
    } catch (err) {
      return { ok: false, code: 'CONFIG_INVALID', issues: [{ file, path: [], message: (err as Error).message }] }
    }
    if (result.issues) {
      return {
        ok: false,
        code: 'CONFIG_INVALID',
        issues: result.issues.map((i) => ({ file, path: issuePath(i), message: i.message })),
      }
    }
    const value = deepFreeze(result.value)
    const origin: ValueSource = this.#source.kind === 'objects' ? 'object' : 'file'
    return { ok: true, value, sources: sourcesOf(value, given, envPaths, origin), refs }
  }

  #envOverrides(
    file: string,
    schema: AnySchema,
    value: unknown,
  ): { readonly path: readonly string[]; readonly value: string }[] {
    if (this.#source.kind === 'objects' && !this.#source.env) return []
    const fields: FieldInfo[] = schema.shape === undefined ? leavesOf(file, value) : fieldsOf(file, schema.shape)
    return fields.flatMap((f) => {
      const v = this.#env[f.env]
      return v === undefined ? [] : [{ path: f.path, value: v }]
    })
  }

  #snapshot(file: string, built: Built & { ok: true }, version: number): ConfigSnapshot<unknown> {
    return Object.freeze({
      name: file,
      value: built.value as Readonly<unknown>,
      version,
      loadedAt: this.#now(),
      sources: built.sources,
      refs: deepFreeze(built.refs),
    })
  }

  async load<T>(file: string, schema: StandardSchemaV1<unknown, T>, opts: LoadOptions = {}): Promise<ConfigHandle<T>> {
    const built = await this.#build(file, schema, opts)
    if (!built.ok)
      throw new ConfigError(built.code, `${file}: ${built.issues.map((i) => i.message).join('; ')}`, built.issues)
    const handle = new Handle(this.#snapshot(file, built, 1))
    const list = this.#loaded.get(file) ?? []
    list.push({
      file,
      schema,
      opts,
      handle,
      queue: Promise.resolve(),
      refs: built.refs,
    })
    this.#loaded.set(file, list)
    this.#syncRefs()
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

  #reloadOne(loaded: Loaded): Promise<ReloadResult<unknown>> {
    const run = loaded.queue.then(() => this.#rebuild(loaded))
    loaded.queue = run
    return run
  }

  async #rebuild(loaded: Loaded): Promise<ReloadResult<unknown>> {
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
    loaded.refs = built.refs
    this.#syncRefs()
    const changed = changedPaths(prev.value, built.value)
    if (changed.length === 0) return { status: 'unchanged', snapshot: prev }
    const restart = new Map(
      schema.shape === undefined
        ? []
        : fieldsOf(file, schema.shape)
            .filter((f) => f.restart)
            .map((f) => [f.path.join('.'), f.path] as const),
    )
    const needRestart = changed.filter((p) => restart.has(p))
    if (needRestart.length) this.#log.warn(`${file}: ${needRestart.join(', ')} change on restart`)
    if (needRestart.length === changed.length)
      return { status: 'restart-required', snapshot: prev, fields: needRestart }
    let value = built.value
    if (needRestart.length) {
      value = structuredClone(value)
      for (const p of needRestart) {
        const at = restart.get(p) as readonly string[]
        setPath(value as Record<string, unknown>, at, getPath(prev.value, at))
      }
      deepFreeze(value)
    }
    const next = this.#snapshot(file, { ...built, value }, prev.version + 1)
    handle.snapshot = next
    for (const fn of handle.subscribers) {
      try {
        fn(next, prev)
      } catch (err) {
        this.#log.error(`${file}: subscriber failed: ${(err as Error).message}`)
      }
    }
    const applied = changed.filter((p) => !restart.has(p))
    this.#log.info(`${file}: reloaded (${applied.join(', ')})`)
    return { status: 'swapped', snapshot: next, changed: applied }
  }

  #watch(dir: string): boolean {
    if (this.#closed || this.#watchers.has(dir)) return false
    // FSEvents starts delivering a moment after fs.watch returns, and drops what happens in between: look again once
    // the stream is surely live.
    this.#later(() => {
      this.#signatures(dir)
      this.#changed(dir)
    }, ARM_SETTLE_MS)
    try {
      this.#watchers.set(
        dir,
        this.#watchDir(
          dir,
          () => this.#changed(dir),
          (err) => {
            this.#log.warn(`watch on ${dir} failed: ${err.message}; changes there need a reload`)
            this.#watchers.get(dir)?.close()
            this.#watchers.delete(dir)
          },
        ),
      )
      return true
    } catch (err) {
      this.#log.warn(`cannot watch ${dir}: ${(err as Error).message}`)
      return false
    }
  }

  /** Watches the directory of each `${file:…}` target read by the last good build of a held config; closes the rest. */
  #syncRefs(): void {
    if (this.#source.kind !== 'directory' || !this.#source.watch) return
    const owners = new Map<string, Set<string>>()
    const targets = new Map<string, Set<string>>()
    for (const { file, refs } of [...this.#loaded.values()].flat()) {
      for (const ref of refs) {
        if (!ref.watched) continue
        const target = path.resolve(ref.target)
        const dir = path.dirname(target)
        owners.set(dir, (owners.get(dir) ?? new Set()).add(file))
        targets.set(dir, (targets.get(dir) ?? new Set()).add(target))
      }
    }
    const sourceDir = path.resolve(this.#source.dir)
    for (const [dir, watcher] of this.#watchers) {
      if (dir === sourceDir || owners.has(dir)) continue
      watcher.close()
      this.#watchers.delete(dir)
      for (const p of this.#refPaths.get(dir) as Set<string>) this.#stats.delete(p)
    }
    this.#refDirs = owners
    this.#refPaths = targets
    // A target was read before its watch existed: a change in between would be lost, so check once now.
    for (const dir of owners.keys()) if (this.#watch(dir)) this.#changed(dir)
  }

  /** Files held from `dir`: config files of the source dir, and config files with a `${file:}` target there. */
  #filesIn(dir: string): Set<string> {
    const source = this.#source as Extract<ConfigSourceSpec, { kind: 'directory' }>
    const files = new Set(this.#refDirs.get(dir))
    if (dir === path.resolve(source.dir)) {
      for (const file of this.#loaded.keys()) files.add(file)
      for (const key of this.#raw.keys()) files.add(key.slice(key.indexOf(':') + 1))
    }
    return files
  }

  /** One re-read per directory per debounce window: editors and FSEvents deliver a change as several events. */
  #changed(dir: string): void {
    if (this.#closed) return
    const source = this.#source as Extract<ConfigSourceSpec, { kind: 'directory' }>
    clearTimeout(this.#timers.get(dir))
    this.#timers.set(
      dir,
      setTimeout(() => {
        this.#timers.delete(dir)
        for (const file of this.#filesIn(dir)) void this.reload(file)
      }, source.debounceMs ?? 50),
    )
  }

  /** A timer that never keeps the process alive and dies with the loader. */
  #later(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      if (!this.#closed) fn()
    }, ms)
    timer.unref()
    return timer
  }

  #schedulePoll(ms: number): void {
    this.#poll = this.#later(() => {
      for (const dir of this.#watchers.keys()) if (this.#signatures(dir)) this.#changed(dir)
      this.#schedulePoll(ms)
    }, ms)
  }

  /** Stats every path held from `dir`; true when any differs from the last look or is new (one harmless re-read). */
  #signatures(dir: string): boolean {
    const source = this.#source as Extract<ConfigSourceSpec, { kind: 'directory' }>
    const paths = new Set(this.#refPaths.get(dir))
    if (dir === path.resolve(source.dir)) for (const file of this.#filesIn(dir)) paths.add(path.join(dir, file))
    let changed = false
    for (const p of paths) {
      let sig = 'missing'
      try {
        const st = fs.statSync(p)
        sig = `${st.mtimeMs}:${st.size}:${st.ino}`
      } catch {}
      if (this.#stats.get(p) !== sig) changed = true
      this.#stats.set(p, sig)
    }
    return changed
  }

  async close(): Promise<void> {
    this.#closed = true
    clearTimeout(this.#poll)
    for (const w of this.#watchers.values()) w.close()
    this.#watchers.clear()
    for (const t of this.#timers.values()) clearTimeout(t)
    this.#timers.clear()
  }
}

export function createConfigLoader(source: ConfigSourceSpec, log: ConfigLogger, seams: LoaderSeams = {}): ConfigLoader {
  return new Loader(source, log, seams)
}
