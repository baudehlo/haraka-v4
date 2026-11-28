/**
 * Values may reference the environment or a file instead of holding a secret:
 * - `${env:NAME}` and `${env:NAME:-fallback}`
 * - `${file:/run/secrets/name}` (trailing newline trimmed)
 * A reference must be the whole value. Unresolvable references fail validation (`CONFIG_REF_UNRESOLVED`) and,
 * on reload, keep the old snapshot.
 */
export type ValueRef = `\${env:${string}}` | `\${file:${string}}`

export interface ResolvedRef {
  readonly ref: ValueRef
  readonly kind: 'env' | 'file'
  readonly target: string
  /** For file refs: watched like a config file. */
  readonly watched: boolean
}

/**
 * Precedence for every key: env > file > schema default (00 §9.5). The derived env name is
 * `HARAKA_<FILE>__<SECTION>__<KEY>`, upper-cased, non-alphanumerics as `_`: `smtp.ini [main] max_bytes` →
 * `HARAKA_SMTP__MAIN__MAX_BYTES`. A field's `env` option replaces it. Library mode: object > schema default, and env
 * applies only when `createServer({ env: true })`.
 */
export type ValueSource = 'env' | 'file' | 'object' | 'default'
