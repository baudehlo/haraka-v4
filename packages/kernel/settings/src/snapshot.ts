import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { ResolvedRef, ValueSource } from './refs.ts'

export type ConfigFormat = 'ini' | 'json' | 'yaml' | 'list' | 'value' | 'binary'

export interface ConfigIssue {
  readonly file: string
  /** Section/key path; empty for a file-level problem. */
  readonly path: readonly string[]
  readonly message: string
  readonly line?: number
}

/** `CONFIG_SCHEMA`: the schema itself is malformed (unknown field type, bad default); a programming error. */
export type ConfigErrorCode =
  | 'CONFIG_NOT_FOUND'
  | 'CONFIG_PARSE'
  | 'CONFIG_INVALID'
  | 'CONFIG_REF_UNRESOLVED'
  | 'CONFIG_SCHEMA'

/**
 * Carries the fields of Haraka core's `HarakaError` (`code`, `temporary`), which recognises an error by them: this
 * package imports nothing from Haraka, so it can stand alone.
 */
export class ConfigError extends Error {
  readonly code: ConfigErrorCode
  readonly temporary: boolean = false
  readonly issues: readonly ConfigIssue[]

  constructor(code: ConfigErrorCode, message: string, issues: readonly ConfigIssue[]) {
    super(message)
    this.name = new.target.name
    this.code = code
    this.issues = issues
  }
}

/**
 * An immutable, validated config value. Hooks read `ctx.config` from the snapshot their phase started with; a reload
 * produces a new snapshot and never mutates an old one (00 §3.2.5).
 */
export interface ConfigSnapshot<T> {
  readonly name: string
  readonly value: Readonly<T>
  /** Increases by one per successful swap. */
  readonly version: number
  readonly loadedAt: number
  /** Where each top-level and nested key's value came from, keyed by dotted path. */
  readonly sources: ReadonlyMap<string, ValueSource>
  readonly refs: readonly ResolvedRef[]
}

export type ReloadResult<T> =
  | { readonly status: 'swapped'; readonly snapshot: ConfigSnapshot<T>; readonly changed: readonly string[] }
  | { readonly status: 'unchanged'; readonly snapshot: ConfigSnapshot<T> }
  /** The new file failed parsing, validation or ref resolution: the old snapshot stays live and the issues are logged. */
  | { readonly status: 'kept-old'; readonly snapshot: ConfigSnapshot<T>; readonly issues: readonly ConfigIssue[] }
  /** Only `restart` fields changed: the old values stay until restart. */
  | { readonly status: 'restart-required'; readonly snapshot: ConfigSnapshot<T>; readonly fields: readonly string[] }

export interface ConfigHandle<T> {
  current(): ConfigSnapshot<T>
  /** Called after each swap, never for kept-old; a throw is logged. Returns an unsubscribe function. */
  subscribe(onSwap: (next: ConfigSnapshot<T>, prev: ConfigSnapshot<T>) => void): () => void
}

export interface LoadOptions {
  readonly format?: ConfigFormat
  /** Missing file = schema defaults. Default true; false makes a missing file CONFIG_NOT_FOUND. */
  readonly optional?: boolean
  /**
   * The plugin's own config dir: its file is the base the install's file is merged over, key by key. It is re-read
   * on each reload, not watched: it changes with the plugin package, which needs a restart.
   */
  readonly defaultsDir?: string
}

/** Where a loader reads from. The daemon uses `directory`; library mode passes `objects` (00 §9.5). */
export type ConfigSourceSpec =
  | {
      readonly kind: 'directory'
      readonly dir: string
      readonly watch: boolean
      readonly debounceMs?: number
      /**
       * With `watch`: how often the held files are stat()ed as a safety net for events the OS dropped (macOS
       * FSEvents loses some right after a watch starts). Default 10 s; 0 turns it off.
       */
      readonly pollMs?: number
    }
  | { readonly kind: 'objects'; readonly objects: LibraryConfig; readonly env: boolean }

/**
 * Library-mode config: one plain object per config file, keyed by file name without extension
 * (`smtp`, `tls`, `rcpt-allow`, `plugins`), each in the same shape the file's schema validates.
 */
export type LibraryConfig = Readonly<Record<string, unknown>>

export interface ConfigLoader {
  /** Fails with ConfigError at boot; later reloads use keep-old-on-invalid. */
  /**
   * Takes any Standard Schema. One without a DSL `shape` has no restart fields, and env overrides apply to the leaves
   * present in the file.
   */
  load<T>(file: string, schema: StandardSchemaV1<unknown, T>, opts?: LoadOptions): Promise<ConfigHandle<T>>
  /** Raw, schema-less reads for legacy `this.config.get()`. Same files, same watcher. */
  raw(file: string, format: ConfigFormat): Promise<unknown>
  reload(file?: string): Promise<readonly ReloadResult<unknown>[]>
  close(): Promise<void>
}

/** The logger calls the loader makes; Haraka core's `Logger` has them. */
export interface ConfigLogger {
  child(context: { readonly scope: 'config'; readonly origin: 'config' }): ConfigLogger
  info(msg: string): void
  warn(msg: string): void
  error(msg: string): void
}

export type ConfigLoaderFactory = (source: ConfigSourceSpec, log: ConfigLogger) => ConfigLoader
