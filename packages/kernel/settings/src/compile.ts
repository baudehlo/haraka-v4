import { isIP } from 'node:net'

import { Address } from '@haraka/email-address'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { ConfigSchema, Field, FieldDef, FieldType, Infer, JsonSchema, Shape } from './schema.ts'
import { ConfigError } from './snapshot.ts'

type Path = readonly string[]
type JsonType = 'string' | 'null' | 'integer' | 'number' | 'boolean' | 'array' | 'object'
type Coerced = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string }

interface CompiledField {
  readonly type: FieldType
  readonly optional: boolean
  /** Input form, for JSON Schema. */
  readonly rawDefault: unknown
  readonly hasDefault: boolean
  readonly value: unknown
  readonly def: FieldDef | null
}

const SCALARS = new Set([
  'string',
  'int',
  'number',
  'bool',
  'duration',
  'bytes',
  'secret',
  'ip',
  'cidr',
  'host',
  'email',
  'url',
  'path',
])
const TRUE = new Set(['true', 'yes', 'on', '1'])
const FALSE = new Set(['false', 'no', 'off', '0'])
const DURATION = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/
const DURATION_MS: Readonly<Record<string, number>> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }
/** No `i` flag: the source is exported as a JSON Schema pattern. */
const BYTES = /^(\d+(?:\.\d+)?)\s*([kKmMgGtT]?)(?:[iI]?[bB])?$/
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i

/** `s` is exactly one RFC 5321 mailbox (`user@domain`, no angle brackets). */
const isMailbox = (s: string): boolean => {
  try {
    return s !== '' && new Address(s).address === s
  } catch {
    return false
  }
}

const ok = (value: unknown): Coerced => ({ ok: true, value })
const fail = (message: string): Coerced => ({ ok: false, message })

function listItemType(type: string): string | null {
  if (type === 'list') return 'string'
  const inner = /^list<(\w+)>$/.exec(type)?.[1]
  return inner !== undefined && SCALARS.has(inner) ? inner : null
}

const isFieldType = (type: string): type is FieldType =>
  SCALARS.has(type) || listItemType(type) !== null || (type.startsWith('enum:') && type.length > 5)

const isFieldDef = (value: unknown): value is FieldDef =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { type?: unknown }).type === 'string' &&
  isFieldType((value as { type: string }).type)

function isHost(s: string): boolean {
  const name = s.endsWith('.') ? s.slice(0, -1) : s
  return name.length > 0 && name.length <= 253 && name.split('.').every((label) => HOST_LABEL.test(label))
}

function isCidr(s: string): boolean {
  const [ip = '', prefix, ...rest] = s.split('/')
  const family = isIP(ip)
  if (family === 0 || rest.length) return false
  if (prefix === undefined) return true
  if (!/^\d{1,3}$/.test(prefix)) return false
  return Number(prefix) <= (family === 4 ? 32 : 128)
}

function scaleNumber(n: number, unit: number): Coerced {
  const value = n * unit
  return Number.isInteger(value) ? ok(value) : fail('must be a whole number of units')
}

function coerceScalar(type: string, raw: unknown): Coerced {
  if (type === 'int') {
    const n = typeof raw === 'string' && /^-?\d+$/.test(raw.trim()) ? Number(raw) : raw
    return typeof n === 'number' && Number.isInteger(n) ? ok(n) : fail('expected an integer')
  }
  if (type === 'number') {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
    return typeof n === 'number' && Number.isFinite(n) ? ok(n) : fail('expected a number')
  }
  if (type === 'bool') {
    if (typeof raw === 'boolean') return ok(raw)
    const s = String(raw).trim().toLowerCase()
    if (TRUE.has(s)) return ok(true)
    if (FALSE.has(s)) return ok(false)
    return fail('expected true/false, yes/no, on/off or 1/0')
  }
  if (type === 'duration') {
    if (typeof raw === 'number') return raw >= 0 ? scaleNumber(raw, 1000) : fail('expected a non-negative duration')
    const m = typeof raw === 'string' ? DURATION.exec(raw.trim()) : null
    return m
      ? scaleNumber(Number(m[1]), DURATION_MS[m[2] ?? 's'] as number)
      : fail('expected a duration such as 30s, 5m or 250ms')
  }
  if (type === 'bytes') {
    if (typeof raw === 'number') return raw >= 0 ? scaleNumber(raw, 1) : fail('expected a non-negative size')
    const m = typeof raw === 'string' ? BYTES.exec(raw.trim()) : null
    if (!m) return fail('expected a size such as 512, 64KB or 25MB')
    const power = ' kmgt'.indexOf((m[2] || ' ').toLowerCase())
    return scaleNumber(Number(m[1]), 1024 ** power)
  }
  if (typeof raw !== 'string') return fail('expected a string')
  if (type === 'ip') return isIP(raw) ? ok(raw) : fail('expected an IP address')
  if (type === 'cidr') return isCidr(raw) ? ok(raw) : fail('expected an address or CIDR prefix')
  if (type === 'host') return isHost(raw) ? ok(raw.toLowerCase()) : fail('expected a host name')
  if (type === 'email') return isMailbox(raw) ? ok(raw) : fail('expected an email address')
  if (type === 'url') return URL.canParse(raw) ? ok(raw) : fail('expected a URL')
  if (type === 'path') return raw === '' ? fail('expected a path') : ok(raw)
  return ok(raw)
}

function coerce(type: FieldType, raw: unknown): Coerced {
  if (type.startsWith('enum:')) {
    const values = type.slice(5).split('|')
    return typeof raw === 'string' && values.includes(raw) ? ok(raw) : fail(`expected one of ${values.join(', ')}`)
  }
  const item = listItemType(type)
  if (item === null) return coerceScalar(type, raw)
  const parts = typeof raw === 'string' ? raw.split(/[\s,]+/).filter(Boolean) : raw
  if (!Array.isArray(parts)) return fail('expected a list')
  const out: unknown[] = []
  for (const [i, part] of parts.entries()) {
    const r = coerceScalar(item, part)
    if (!r.ok) return fail(`item ${i}: ${r.message}`)
    out.push(r.value)
  }
  return ok(Object.freeze(out))
}

function checkBounds(value: unknown, def: FieldDef | null): string | null {
  if (typeof value !== 'number' || def === null) return null
  if (def.min !== undefined && value < def.min) return `must be at least ${def.min}`
  if (def.max !== undefined && value > def.max) return `must be at most ${def.max}`
  return null
}

function compileField(field: Field, path: Path): CompiledField {
  let type: string
  let optional = false
  let hasDefault = false
  let rawDefault: unknown
  let def: FieldDef | null = null
  if (typeof field === 'string') {
    const eq = field.indexOf('=')
    if (eq >= 0) {
      type = field.slice(0, eq)
      hasDefault = true
      rawDefault = field.slice(eq + 1)
    } else if (field.endsWith('?')) {
      type = field.slice(0, -1)
      optional = true
    } else {
      type = field
    }
  } else {
    def = field
    type = field.type
    optional = field.optional === true
    hasDefault = field.default !== undefined
    rawDefault = field.default
  }
  if (!isFieldType(type)) throw new ConfigError('CONFIG_SCHEMA', `${path.join('.')}: unknown field type '${type}'`, [])
  let value: unknown = null
  if (hasDefault) {
    const r = coerce(type, rawDefault)
    const problem = r.ok ? checkBounds(r.value, def) : r.message
    if (problem !== null) throw new ConfigError('CONFIG_SCHEMA', `${path.join('.')}: bad default: ${problem}`, [])
    value = (r as { value: unknown }).value
  }
  return { type, optional, hasDefault, rawDefault, value, def }
}

type Node =
  | { readonly kind: 'field'; readonly field: CompiledField }
  | { readonly kind: 'section'; readonly entries: readonly (readonly [string, Node])[] }

function compileShape(shape: Shape, path: Path): Node {
  const entries: (readonly [string, Node])[] = []
  for (const [key, value] of Object.entries(shape)) {
    const at = [...path, key]
    const node: Node =
      typeof value === 'string' || isFieldDef(value)
        ? { kind: 'field', field: compileField(value, at) }
        : compileShape(value, at)
    entries.push([key, node])
  }
  return { kind: 'section', entries }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Keys not in the shape are ignored: v3 tolerated them, and plugin bindings may carry extra args. */
function validateNode(node: Node, input: unknown, path: Path, issues: StandardSchemaV1.Issue[]): unknown {
  if (node.kind === 'field') {
    const { field } = node
    if (input === undefined || input === null) {
      if (field.hasDefault || field.optional) return field.value
      issues.push({ message: 'required', path })
      return undefined
    }
    const r = coerce(field.type, input)
    const problem = r.ok ? checkBounds(r.value, field.def) : r.message
    if (problem !== null) {
      issues.push({ message: problem, path })
      return undefined
    }
    return (r as { value: unknown }).value
  }
  const source = input === undefined || input === null ? {} : input
  if (!isRecord(source)) {
    issues.push({ message: 'expected a section', path })
    return undefined
  }
  const out: Record<string, unknown> = {}
  for (const [key, child] of node.entries) {
    out[key] = validateNode(child, Object.hasOwn(source, key) ? source[key] : undefined, [...path, key], issues)
  }
  return Object.freeze(out)
}

function collectSecrets(node: Node, path: Path, out: (readonly string[])[]): void {
  if (node.kind === 'field') {
    if (node.field.type === 'secret' || node.field.type === 'list<secret>') out.push(path)
    return
  }
  for (const [key, child] of node.entries) collectSecrets(child, [...path, key], out)
}

const FORMATS: Readonly<Record<string, string>> = { host: 'hostname', email: 'email', url: 'uri' }

function scalarJson(type: string): JsonSchema {
  if (type === 'int') return { type: 'integer' }
  if (type === 'number') return { type: 'number' }
  if (type === 'bool') return { type: 'boolean' }
  if (type === 'duration') return { type: ['number', 'string'], pattern: DURATION.source }
  if (type === 'bytes') return { type: ['integer', 'string'], pattern: BYTES.source }
  const format = FORMATS[type]
  return format === undefined ? { type: 'string' } : { type: 'string', format }
}

function fieldJson(field: CompiledField): JsonSchema {
  const { type, def } = field
  const item = listItemType(type)
  let schema: JsonSchema = type.startsWith('enum:')
    ? { type: 'string', enum: type.slice(5).split('|') }
    : item !== null
      ? { type: 'array', items: scalarJson(item) }
      : scalarJson(type)
  if (field.optional) {
    const t = schema.type as JsonType | readonly JsonType[]
    schema = { ...schema, type: typeof t === 'string' ? [t, 'null'] : [...t, 'null'] }
    if (schema.enum) schema = { ...schema, enum: [...schema.enum, null] }
  }
  const raw = type === 'duration' || type === 'bytes'
  return {
    ...schema,
    ...(field.hasDefault ? { default: raw ? field.rawDefault : field.value } : {}),
    ...(type === 'secret' || type === 'list<secret>' ? { writeOnly: true } : {}),
    ...(def?.description === undefined ? {} : { description: def.description }),
    ...(def?.min === undefined ? {} : { minimum: def.min }),
    ...(def?.max === undefined ? {} : { maximum: def.max }),
    ...(def?.env === undefined ? {} : { 'x-haraka-env': def.env }),
    ...(def?.restart === true ? { 'x-haraka-restart': true } : {}),
  }
}

function nodeJson(node: Node): JsonSchema {
  if (node.kind === 'field') return fieldJson(node.field)
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  for (const [key, child] of node.entries) {
    const json = nodeJson(child)
    properties[key] = json
    const needed =
      child.kind === 'field' ? !child.field.optional && !child.field.hasDefault : json.required !== undefined
    if (needed) required.push(key)
  }
  return { type: 'object', properties, additionalProperties: true, ...(required.length ? { required } : {}) }
}

/**
 * Compiles a DSL shape into a Standard Schema (the `schema` of `@haraka/settings` and `haraka`). Validation coerces ini
 * strings to the declared types, fills defaults, and returns frozen values. A malformed shape throws `CONFIG_SCHEMA`
 * here, at definition time, not on the first config load.
 */
export function schema<const S extends Shape>(shape: S): ConfigSchema<Infer<S>> {
  const root = compileShape(shape, [])
  const secrets: (readonly string[])[] = []
  collectSecrets(root, [], secrets)
  return {
    shape,
    secrets,
    '~standard': {
      version: 1,
      vendor: 'haraka',
      validate(value: unknown): StandardSchemaV1.Result<Infer<S>> {
        const issues: StandardSchemaV1.Issue[] = []
        const out = validateNode(root, value, [], issues)
        return issues.length ? { issues } : { value: out as Infer<S> }
      },
    },
    toJSONSchema(opts = {}) {
      return {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        ...(opts.id === undefined ? {} : { $id: opts.id }),
        ...(opts.title === undefined ? {} : { title: opts.title }),
        ...nodeJson(root),
      }
    },
  }
}

/**
 * `base`, validating `map(input)`: renames or fills keys (a v3 key under its v4 name) before coercion. The input is the
 * file after env overrides, so a key set either way is present; defaults are filled afterwards.
 */
export function preprocess<T>(base: ConfigSchema<T>, map: (input: unknown) => unknown): ConfigSchema<T> {
  const std = base['~standard']
  return { ...base, '~standard': { ...std, validate: (input) => std.validate(map(input)) } }
}

/** haraka-config's test for a v3 boolean key: these words are true, anything else is false. */
export const v3True = (value: unknown): boolean => /^(?:true|yes|ok|enabled|on|1)$/i.test(String(value))
