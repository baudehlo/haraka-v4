import type { SmtpClient } from './client.ts'

export interface PoolOptions {
  /** Transactions per connection before it is closed (RSET reuse, 06 M8). */
  readonly maxMessages: number
  /** Idle time before a parked connection is closed with QUIT. */
  readonly idleMs: number
  /** Parked connections per key. */
  readonly maxIdlePerKey: number
}

interface Parked {
  readonly client: SmtpClient
  readonly timer: NodeJS.Timeout
}

/**
 * Idle connections by key (address, port, server name, source address, TLS state), so a later message to the same
 * host reuses one after RSET. A connection is checked out by one attempt at a time; the scheduler's per-destination
 * limit bounds how many exist.
 */
export class ConnectionPool {
  readonly #opts: PoolOptions
  readonly #idle = new Map<string, Parked[]>()
  #closed = false
  reused = 0

  constructor(opts: PoolOptions) {
    this.#opts = opts
  }

  /** An idle, live connection for `key`, or null. */
  take(key: string): SmtpClient | null {
    const list = this.#idle.get(key)
    while (list?.length) {
      const { client, timer } = list.pop() as Parked
      clearTimeout(timer)
      if (list.length === 0) this.#idle.delete(key)
      if (client.closed) continue
      this.reused++
      return client
    }
    return null
  }

  /** Parks a connection after a transaction: RSET first; closed when spent, broken or over the idle limit. */
  async give(key: string, client: SmtpClient): Promise<void> {
    if (client.closed) return
    const list = this.#idle.get(key) ?? []
    if (this.#closed || client.messages >= this.#opts.maxMessages || list.length >= this.#opts.maxIdlePerKey) {
      await client.quit()
      return
    }
    if (!(await client.reset())) {
      client.close('RSET failed')
      return
    }
    const timer = setTimeout(() => this.#expire(key, client), this.#opts.idleMs)
    timer.unref()
    list.push({ client, timer })
    this.#idle.set(key, list)
  }

  #expire(key: string, client: SmtpClient): void {
    const list = this.#idle.get(key)
    const i = list?.findIndex((p) => p.client === client) ?? -1
    if (list && i >= 0) {
      list.splice(i, 1)
      if (list.length === 0) this.#idle.delete(key)
    }
    void client.quit()
  }

  get idle(): number {
    let n = 0
    for (const list of this.#idle.values()) n += list.length
    return n
  }

  async close(): Promise<void> {
    this.#closed = true
    const all = [...this.#idle.values()].flat()
    this.#idle.clear()
    for (const p of all) clearTimeout(p.timer)
    await Promise.all(all.map((p) => p.client.quit()))
  }
}
