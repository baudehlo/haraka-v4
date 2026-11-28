export interface HarakaErrorOptions {
  cause?: unknown
  /** True when retrying the same operation later may succeed: maps to 4xx / IMAP NO [UNAVAILABLE]. */
  temporary?: boolean
}

/**
 * The one error base for every package. `code` is a stable, upper-snake identifier that callers switch on;
 * packages narrow it with their own subclass (`StoreError`, `ConfigError`, ...). Messages are for humans only.
 */
export class HarakaError<Code extends string = string> extends Error {
  readonly code: Code
  readonly temporary: boolean

  constructor(code: Code, message: string, options: HarakaErrorOptions = {}) {
    super(message, { cause: options.cause })
    this.name = new.target.name
    this.code = code
    this.temporary = options.temporary ?? false
  }
}

export type AbortCode = 'ABORT_TIMEOUT' | 'ABORT_DISCONNECT' | 'ABORT_DRAIN' | 'ABORT_SHUTDOWN' | 'ABORT_CANCEL'

/**
 * The `reason` of every AbortSignal that core aborts. Code that catches an abort checks `signal.reason.code`, never the
 * error message. Signals from outside core (a user's `AbortSignal.timeout()`) may carry other reasons.
 */
export class AbortError extends HarakaError<AbortCode> {
  constructor(code: AbortCode, message: string) {
    super(code, message, { temporary: true })
  }
}

export type PluginFailure = 'throw' | 'reject' | 'timeout' | 'invalid-return'

/** A plugin crash as the kernel records it; the error policy (on_error) turns it into a decision. */
export class PluginError extends HarakaError<'PLUGIN_FAILED'> {
  readonly plugin: string
  readonly hook: string
  readonly failure: PluginFailure

  constructor(plugin: string, hook: string, failure: PluginFailure, cause?: unknown) {
    super('PLUGIN_FAILED', `plugin ${plugin} ${failure} in hook ${hook}`, { cause, temporary: true })
    this.plugin = plugin
    this.hook = hook
    this.failure = failure
  }
}
