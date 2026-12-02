import { type ChildProcess, fork } from 'node:child_process'
import path from 'node:path'
import type { AccountId, MailboxId } from '@haraka/core'
import { type Located, type SearchIndex, StoreError, type TextQuery } from '@haraka/store'
import { narrows } from './account-index.ts'
import type { Fts5Options } from './index.ts'

const HOST = path.join(import.meta.dirname, `host${path.extname(import.meta.filename)}`)

export interface Fts5Process extends SearchIndex {
  /** The search process, null until the first call or after it exited. */
  pid(): number | null
}

export interface Fts5ProcessOptions extends Fts5Options {
  /** `node` flags for the search process; the default inherits none. */
  readonly execArgv?: readonly string[]
  /** The search process's environment; default this process's. */
  readonly env?: NodeJS.ProcessEnv
}

type Reply = { readonly id: number; readonly value?: unknown; readonly error?: string }

/**
 * The FTS5 index in its own OS process (08 §6.2: synchronous SQLite never runs on a protocol event loop). One
 * process serves every account under `dir`; it is forked on first use and again after it exits, and calls in flight
 * when it exits fail with SEARCH_UNAVAILABLE. The IPC channel uses V8 serialization, so MODSEQ bigints cross as-is.
 */
export function startFts5Process(opts: Fts5ProcessOptions): Fts5Process {
  let child: ChildProcess | null = null
  let seq = 0
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

  const spawn = (): ChildProcess => {
    const c = fork(HOST, [opts.dir], {
      serialization: 'advanced',
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      execArgv: [...(opts.execArgv ?? [])],
      ...(opts.env ? { env: opts.env } : {}),
    })
    c.on('message', (m: Reply) => {
      const call = pending.get(m.id)
      pending.delete(m.id)
      if (m.error !== undefined) call?.reject(new StoreError('SEARCH_UNAVAILABLE', m.error))
      else call?.resolve(m.value)
    })
    c.once('exit', (code, signal) => {
      if (child === c) child = null
      for (const call of pending.values())
        call.reject(new StoreError('SEARCH_UNAVAILABLE', `search process exited (${code ?? signal})`))
      pending.clear()
    })
    return c
  }

  const call = <T>(method: string, ...args: unknown[]): Promise<T> => {
    child ??= spawn()
    const id = ++seq
    const c = child
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      // with a callback, a closed channel (the process just exited) rejects this call instead of throwing
      // ERR_IPC_CHANNEL_CLOSED as an uncaught exception
      c.send({ id, method, args }, (err) => {
        if (!err) return
        pending.delete(id)
        reject(new StoreError('SEARCH_UNAVAILABLE', err.message))
      })
    })
  }

  return {
    name: 'fts5',
    capabilities: () => ({ substring: true, ranking: false, semantic: false, languages: [] }),
    narrows,
    async apply(account, batch, signal) {
      signal?.throwIfAborted()
      return call('apply', account, batch)
    },
    async *candidates(account: AccountId, mailbox: MailboxId | null, q: TextQuery, signal) {
      for (const page of await call<Located[][]>('candidates', account, mailbox, q)) {
        signal?.throwIfAborted()
        yield page
      }
    },
    watermark: (account) => call('watermark', account),
    reset: (account) => call('reset', account),
    pid: () => child?.pid ?? null,
    async close() {
      const c = child
      if (!c) return
      const exited = new Promise((resolve) => c.once('exit', resolve))
      await call('close')
      c.disconnect()
      await exited
    },
  }
}
