import type { ResolvedRef, ValueRef, ValueSource } from './refs.ts'
import type { FieldDef, Shape } from './schema.ts'
import type { ConfigIssue } from './snapshot.ts'

const REF = /^\$\{(env|file):(.+)\}$/

export type Env = Readonly<Record<string, string | undefined>>

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !Buffer.isBuffer(v)

/** Deep merge: objects merge key by key, anything else in `over` replaces `base`. Returns new objects only. */
export function merge(base: unknown, over: unknown): unknown {
  if (!isRecord(base) || !isRecord(over)) return over === undefined ? base : over
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(over)) {
    if (UNSAFE_KEYS.has(k)) continue
    out[k] = merge(Object.hasOwn(base, k) ? base[k] : undefined, v)
  }
  return out
}

export interface RefContext {
  readonly file: string
  readonly env: Env
  readonly readFile: (path: string) => string
  readonly refs: ResolvedRef[]
  readonly issues: ConfigIssue[]
  /** Dotted paths an env override replaces: left as written. */
  readonly skip?: ReadonlySet<string>
}

/** Replaces whole-value `${env:…}` / `${file:…}` strings (decisions-needed #4); returns a new tree. */
export function resolveRefs(value: unknown, ctx: RefContext, path: readonly string[] = []): unknown {
  if (ctx.skip?.has(path.join('.'))) return value
  if (typeof value === 'string') return resolveRef(value, ctx, path)
  if (Array.isArray(value)) return value.map((v, i) => resolveRefs(v, ctx, [...path, String(i)]))
  if (!isRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(k)) continue
    out[k] = resolveRefs(v, ctx, [...path, k])
  }
  return out
}

function resolveRef(value: string, ctx: RefContext, path: readonly string[]): unknown {
  const m = REF.exec(value)
  if (!m) return value
  const kind = m[1] as 'env' | 'file'
  const body = m[2] as string
  const ref = value as ValueRef
  if (kind === 'env') {
    const dash = body.indexOf(':-')
    const name = dash < 0 ? body : body.slice(0, dash)
    const found = ctx.env[name] ?? (dash < 0 ? undefined : body.slice(dash + 2))
    if (found === undefined) {
      ctx.issues.push({ file: ctx.file, path, message: `environment variable ${name} is not set` })
      return undefined
    }
    ctx.refs.push({ ref, kind, target: name, watched: false })
    return found
  }
  try {
    const text = ctx.readFile(body).replace(/\r?\n$/, '')
    ctx.refs.push({ ref, kind, target: body, watched: true })
    return text
  } catch (err) {
    ctx.issues.push({ file: ctx.file, path, message: `cannot read ${body}: ${(err as Error).message}` })
    return undefined
  }
}

const envPart = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '_')

/** `smtp.ini [main] max_bytes` → `HARAKA_SMTP__MAIN__MAX_BYTES` (decisions-needed #5). */
export function envName(file: string, path: readonly string[]): string {
  const base = file.replace(/\.[^.]+$/, '')
  return ['HARAKA', [envPart(base), ...path.map(envPart)].join('__')].join('_')
}

const isField = (v: unknown): v is FieldDef | string =>
  typeof v === 'string' || (isRecord(v) && typeof v.type === 'string' && !isRecord(v.type))

export interface FieldInfo {
  readonly path: readonly string[]
  readonly env: string
  readonly restart: boolean
}

/** Every leaf of a shape with its env name and restart flag. */
export function fieldsOf(file: string, shape: Shape, path: readonly string[] = []): FieldInfo[] {
  const out: FieldInfo[] = []
  for (const [key, node] of Object.entries(shape)) {
    const at = [...path, key]
    if (!isField(node)) {
      out.push(...fieldsOf(file, node as Shape, at))
      continue
    }
    const def = typeof node === 'string' ? undefined : node
    out.push({ path: at, env: def?.env ?? envName(file, at), restart: def?.restart === true })
  }
  return out
}

/** Leaves of a raw value: env overrides for a schema that has no DSL shape (zod, valibot). */
export function leavesOf(file: string, value: unknown, path: readonly string[] = []): FieldInfo[] {
  if (!isRecord(value)) return path.length ? [{ path, env: envName(file, path), restart: false }] : []
  return Object.entries(value).flatMap(([k, v]) => leavesOf(file, v, [...path, k]))
}

export function setPath(target: Record<string, unknown>, path: readonly string[], value: unknown): void {
  if (path.some((k) => UNSAFE_KEYS.has(k))) return
  let node = target
  for (const key of path.slice(0, -1)) {
    if (!Object.hasOwn(node, key) || !isRecord(node[key])) node[key] = {}
    node = node[key] as Record<string, unknown>
  }
  node[path.at(-1) as string] = value
}

export function getPath(value: unknown, path: readonly string[]): unknown {
  let node = value
  for (const key of path) node = isRecord(node) && Object.hasOwn(node, key) ? node[key] : undefined
  return node
}

/** The source of every leaf of `value`, keyed by dotted path. */
export function sourcesOf(
  value: unknown,
  given: unknown,
  envPaths: ReadonlySet<string>,
  given_source: ValueSource,
  path: readonly string[] = [],
  out = new Map<string, ValueSource>(),
): Map<string, ValueSource> {
  if (isRecord(value)) {
    for (const [k, v] of Object.entries(value))
      sourcesOf(v, getPath(given, [k]), envPaths, given_source, [...path, k], out)
    return out
  }
  const key = path.join('.')
  out.set(key, envPaths.has(key) ? 'env' : given === undefined ? 'default' : given_source)
  return out
}

/** Dotted paths whose leaf value differs between two trees. */
export function changedPaths(a: unknown, b: unknown, path: readonly string[] = [], out: string[] = []): string[] {
  if (isRecord(a) && isRecord(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) changedPaths(a[k], b[k], [...path, k], out)
    return out
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(path.join('.'))
  return out
}

/** The path to the first value that contains its own ancestor (a yaml alias cycle), or undefined. */
export function cycleAt(
  value: unknown,
  path: readonly string[] = [],
  open = new Set<object>(),
  done = new WeakSet<object>(),
): readonly string[] | undefined {
  if (typeof value !== 'object' || value === null || Buffer.isBuffer(value) || done.has(value)) return undefined
  if (open.has(value)) return path
  open.add(value)
  for (const [k, v] of Object.entries(value)) {
    const found = cycleAt(v, [...path, k], open, done)
    if (found) return found
  }
  open.delete(value)
  done.add(value)
  return undefined
}

/** Freezes a tree in place. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Buffer.isBuffer(value) && !Object.isFrozen(value)) {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}
