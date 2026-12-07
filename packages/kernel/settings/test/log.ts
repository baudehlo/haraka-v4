import type { createConfigLoader } from '@haraka/settings'

export interface Line {
  readonly level: 'info' | 'warn' | 'error'
  readonly msg: string
  readonly scope?: string
  readonly origin?: string
}

type Log = Parameters<typeof createConfigLoader>[1]

/** A logger with only the calls the loader makes, keeping each line with its bound context. */
export function recordingLog(lines: Line[] = [], context: Omit<Line, 'level' | 'msg'> = {}): Log {
  const at = (level: Line['level']) => (msg: string) => void lines.push({ level, msg, ...context })
  return {
    child: (more) => recordingLog(lines, { ...context, ...more }),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
  }
}
