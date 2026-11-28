import type { SchemaFactory, Infer } from '@haraka/config'
import { definePlugin, reject } from '@haraka/core'
declare const schema: SchemaFactory
const s = schema({
  main: {
    domains: 'list',
    max_rcpts: 'int=100',
    mode: 'enum:a|b',
    token: 'secret?',
    t: { type: 'duration', default: 5 },
  },
})
type T = Infer<typeof s.shape>
export const x: T | null = null
export const p = definePlugin({
  name: 'rcpt-allow',
  config: { file: 'rcpt-allow.ini', schema: s },
  hooks: {
    rcpt(ctx) {
      const m: 'a' | 'b' = ctx.config.main.mode
      const n: number = ctx.config.main.max_rcpts + ctx.config.main.t
      const tok: string | null = ctx.config.main.token
      if (m === 'a' && n > 1 && tok) return reject(550, '5.7.1', 'x')
    },
  },
})
