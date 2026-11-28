/**
 * The only context-sensitive layer (08 §4.1). It knows CRLF, quoted strings (so `{5}` inside quotes is not a literal)
 * and a literal marker just before CRLF: `{n}`, `{n+}` (non-sync: LITERAL+, or LITERAL- up to
 * 4096 bytes), `~{n}` (BINARY literal8). It never answers by itself: the session decides on every `literal-announced`.
 */
export type FramerEvent =
  /** A piece of the current command, CRLF excluded. */
  | { readonly type: 'line'; readonly bytes: Uint8Array }
  | {
      readonly type: 'literal-announced'
      readonly tag: string | null
      readonly size: number
      readonly sync: boolean
      readonly binary: boolean
    }
  /** Streaming mode (APPEND above the threshold): chunks straight to the blob writer. */
  | { readonly type: 'literal-chunk'; readonly bytes: Uint8Array; readonly final: boolean }
  /** Buffered mode, below the streaming threshold. */
  | { readonly type: 'literal'; readonly bytes: Uint8Array }
  | { readonly type: 'command-end' }
  /** In `idle` mode: the client sent DONE. */
  | { readonly type: 'idle-done' }
  /** In `authenticate` mode: one raw SASL line (base64 or `*`). */
  | { readonly type: 'auth-line'; readonly bytes: Uint8Array }
  | { readonly type: 'error'; readonly reason: FramerError; readonly tag: string | null }

export type FramerError =
  | 'line-too-long'
  | 'literal-too-large'
  | 'too-many-literals'
  | 'command-too-large'
  | 'bad-literal'
  | 'non-sync-too-large'

export type FramerMode = 'command' | 'idle' | 'authenticate'

export interface FramerLimits {
  /** Command line excluding literals (08 §7: 64 KiB). */
  readonly maxLine: number
  /** RFC 7888: 4096 under LITERAL-; under LITERAL+ only `maxLiteral` applies. */
  readonly maxNonSyncLiteral: number
  /** = APPENDLIMIT. */
  readonly maxLiteral: number
  readonly maxLiteralsPerCommand: number
  readonly maxCommandBytes: number
  /** Literals larger than this stream as chunks. */
  readonly streamThreshold: number
}

/** Pure. Splitting the same bytes anywhere must give the same events (the main fuzz oracle, 08 §8). */
export interface Framer {
  push(bytes: Uint8Array): readonly FramerEvent[]
  /** Session says yes; for a sync literal the driver then writes the `+` continuation. */
  acceptLiteral(): void
  /** Sync: nothing was sent, drop to the next line. Non-sync: swallow n bytes. */
  rejectLiteral(): void
  setMode(mode: FramerMode): void
}

export type FramerFactory = (limits: FramerLimits) => Framer
