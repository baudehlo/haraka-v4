import { HarakaError, type Cancellable, type Clock, type KeyValueStore } from '@haraka/core'
import { systemClock } from './clock.ts'

export interface MemoryKv extends KeyValueStore {
  /** Stops the sweep timer. */
  close(): void
}

interface Entry {
  value: string
  expires: number | undefined
}

/**
 * A KeyValueStore for one process. Expired keys read as absent (lazy expiry); an unref'd timer removes them every
 * `sweepMs` so keys nobody reads again do not accumulate. TTLs follow the clock's wall time, like Redis.
 */
export function createMemoryKv(clock: Clock = systemClock, sweepMs = 60_000): MemoryKv {
  const entries = new Map<string, Entry>()
  const expiry = (ttlSeconds: number | undefined) =>
    ttlSeconds === undefined ? undefined : clock.now() + ttlSeconds * 1000
  const live = (key: string): Entry | undefined => {
    const entry = entries.get(key)
    if (entry?.expires !== undefined && entry.expires <= clock.now()) {
      entries.delete(key)
      return undefined
    }
    return entry
  }
  const sweep = setInterval(() => {
    for (const key of entries.keys()) live(key)
  }, sweepMs)
  sweep.unref()

  return {
    async get(key: string, signal?: Cancellable) {
      signal?.throwIfAborted()
      return live(key)?.value ?? null
    },
    async set(key: string, value: string, ttlSeconds?: number, signal?: Cancellable) {
      signal?.throwIfAborted()
      entries.set(key, { value, expires: expiry(ttlSeconds) })
    },
    /** Like Redis INCRBY; the TTL applies only when the key is new. */
    async incr(key: string, by = 1, ttlSeconds?: number, signal?: Cancellable) {
      signal?.throwIfAborted()
      const entry = live(key)
      if (entry === undefined) {
        entries.set(key, { value: String(by), expires: expiry(ttlSeconds) })
        return by
      }
      const current = Number(entry.value)
      if (!Number.isSafeInteger(current)) throw new HarakaError('KV_COMMAND', `kv: ${key} is not an integer`)
      entry.value = String(current + by)
      return current + by
    },
    async delete(key: string, signal?: Cancellable) {
      signal?.throwIfAborted()
      return live(key) !== undefined && entries.delete(key)
    },
    close() {
      clearInterval(sweep)
    },
  }
}
