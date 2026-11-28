import type { StandardSchemaV1 } from '@haraka/core'

/**
 * The field-type DSL (00 §4.2 sketch): a string per key, `type`, `type=default` or `type?` (optional, null when
 * unset). One shape serves ini sections, json and yaml.
 *
 * - `duration` takes `30s`, `5m`, `250ms` or a bare number of seconds; the value is milliseconds.
 * - `bytes` takes `25MB`, `512k` or a bare number; the value is bytes.
 * - `list` takes an ini comma/space list or a json/yaml array.
 * - `secret` values are redacted in logs, `haraka config show` and JSON Schema examples.
 * - `enum:a|b|c` is a string union.
 */
export type ScalarType =
  | 'string'
  | 'int'
  | 'number'
  | 'bool'
  | 'duration'
  | 'bytes'
  | 'secret'
  | 'ip'
  | 'cidr'
  | 'host'
  | 'email'
  | 'url'
  | 'path'
export type ListType = 'list' | `list<${ScalarType}>`
export type EnumType = `enum:${string}`
export type FieldType = ScalarType | ListType | EnumType

export type FieldString = FieldType | `${FieldType}=${string}` | `${FieldType}?`

/** The object form, when a field needs docs, bounds or an explicit env name. */
export interface FieldDef<T extends FieldType = FieldType> {
  readonly type: T
  readonly default?: unknown
  readonly optional?: boolean
  readonly description?: string
  readonly min?: number
  readonly max?: number
  /** Replaces the derived `HARAKA_<FILE>__<SECTION>__<KEY>` name. */
  readonly env?: string
  /** A change needs a restart: reload keeps the old value and reports it. */
  readonly restart?: boolean
}

export type Field = FieldString | FieldDef
export interface Shape {
  readonly [key: string]: Field | Shape
}

type ScalarValue<T extends string> = T extends 'int' | 'number' | 'duration' | 'bytes'
  ? number
  : T extends 'bool'
    ? boolean
    : string

type Split<S extends string> = S extends `${infer A}|${infer B}` ? A | Split<B> : S

type TypeValue<T extends string> = T extends `enum:${infer Values}`
  ? Split<Values>
  : T extends 'list'
    ? string[]
    : T extends `list<${infer S}>`
      ? ScalarValue<S>[]
      : ScalarValue<T>

type FieldValue<F> = F extends `${infer T}?`
  ? TypeValue<T> | null
  : F extends `${infer T}=${string}`
    ? TypeValue<T>
    : F extends FieldType
      ? TypeValue<F>
      : F extends { readonly type: infer T extends string; readonly optional: true }
        ? TypeValue<T> | null
        : F extends { readonly type: infer T extends string }
          ? TypeValue<T>
          : never

/** The validated config type a shape describes. */
export type Infer<S extends Shape> = { readonly [K in keyof S]: S[K] extends Shape ? Infer<S[K]> : FieldValue<S[K]> }

/** A subset of JSON Schema 2020-12: what `toJSONSchema` emits for editors. */
export interface JsonSchema {
  readonly $schema?: 'https://json-schema.org/draft/2020-12/schema'
  readonly $id?: string
  readonly title?: string
  readonly description?: string
  readonly type?:
    | 'object'
    | 'array'
    | 'string'
    | 'integer'
    | 'number'
    | 'boolean'
    | 'null'
    | readonly ('string' | 'null' | 'integer' | 'number' | 'boolean')[]
  readonly properties?: Readonly<Record<string, JsonSchema>>
  readonly additionalProperties?: boolean | JsonSchema
  readonly required?: readonly string[]
  readonly items?: JsonSchema
  readonly enum?: readonly unknown[]
  readonly default?: unknown
  readonly minimum?: number
  readonly maximum?: number
  readonly pattern?: string
  readonly format?: string
  readonly writeOnly?: boolean
  readonly 'x-haraka-env'?: string
  readonly 'x-haraka-restart'?: boolean
}

/**
 * A compiled schema. It is a Standard Schema, so core's `PluginConfigSpec` takes it, and so does anything else that
 * accepts Standard Schema. Validation coerces ini strings (`'true'` → true), which is why declaring the type is enough:
 * v3's `booleans: [...]` list goes away.
 */
export interface ConfigSchema<T> extends StandardSchemaV1<unknown, T> {
  readonly shape: Shape
  /** Paths of every `secret` field, for redaction. */
  readonly secrets: readonly (readonly string[])[]
  toJSONSchema(opts?: { readonly id?: string; readonly title?: string }): JsonSchema
}

/** Implemented by the config work package; exported as `schema` from `@haraka/config` and `haraka`. */
export type SchemaFactory = <S extends Shape>(shape: S) => ConfigSchema<Infer<S>>
