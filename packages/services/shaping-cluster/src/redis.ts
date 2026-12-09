import { randomBytes } from 'node:crypto'
import { createRedisClient, type RedisClient, type RedisEndpointOptions } from '@haraka/redis'
import { fireOverride, forgotten, overrideId, type ShapingEvent, type ShapingOverride } from '@haraka/outbound'
import { type ClusterShapingOptions, ClusterShapingBackend, type ShapingStore } from './backend.ts'

export interface RedisShapingOptions extends ClusterShapingOptions, RedisEndpointOptions {
  /** Prefix of its keys (default `haraka:shaping:`): clusters sharing one Redis need different prefixes. */
  readonly prefix?: string
}

/**
 * Counts one match in the sorted set KEYS[1] (score: the time) and, when the rule fires, empties it and returns the
 * override stored under ARGV[6] in the hash KEYS[2] ('' when none); nil while below the threshold. The set expires one
 * window after its last match.
 */
const COUNT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[5]) then return false end
redis.call('DEL', KEYS[1])
return redis.call('HGET', KEYS[2], ARGV[6]) or ''
`

/** Sets field ARGV[1] of hash KEYS[1] to ARGV[3] ('' deletes it) if it still holds ARGV[2]; else returns what it holds. */
const SWAP = `
local held = redis.call('HGET', KEYS[1], ARGV[1]) or ''
if held ~= ARGV[2] then return held end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
return 1
`

/** Hosts firing the same rule at once each retry once per other host's write; more means something is wrong. */
const MAX_SWAPS = 8

/**
 * Redis or Valkey: per override id a sorted set of match times (`<prefix>hits:<id>`), and one hash of the overrides
 * (`<prefix>overrides`, id → JSON). Each match is counted by one script, so counting is exact; an override is written
 * by compare-and-swap, so two hosts firing the same rule together count as two firings.
 */
class RedisShapingStore implements ShapingStore {
  readonly #client: RedisClient
  readonly #prefix: string
  readonly #overrides: string

  constructor(options: RedisShapingOptions) {
    this.#client = createRedisClient(options)
    this.#prefix = options.prefix ?? 'haraka:shaping:'
    this.#overrides = `${this.#prefix}overrides`
  }

  /** 1 when swapped, else the data the field holds now. */
  async #swap(id: string, held: string, next: string): Promise<1 | string> {
    return (await this.#client.command(['EVAL', SWAP, '1', this.#overrides, id, held, next])) as 1 | string
  }

  async report(e: ShapingEvent, now: number): Promise<boolean> {
    const id = overrideId(e)
    const member = `${now}:${randomBytes(6).toString('hex')}`
    const args = [String(now - e.windowMs), String(now), member, String(Math.max(1, e.windowMs)), String(e.threshold)]
    const hits = `${this.#prefix}hits:${id}`
    let held = (await this.#client.command(['EVAL', COUNT, '2', hits, this.#overrides, ...args, id])) as string | null
    if (held === null) return false
    for (let attempt = 1; ; attempt++) {
      const before = held ? (JSON.parse(held) as ShapingOverride) : undefined
      const swapped = await this.#swap(id, held, JSON.stringify(fireOverride(e, before, now)))
      if (swapped === 1) return true
      if (attempt >= MAX_SWAPS) throw new Error(`override ${id} changed ${attempt} times while being written`)
      held = swapped
    }
  }

  async set(o: ShapingOverride): Promise<void> {
    await this.#client.command(['HSET', this.#overrides, o.id, JSON.stringify(o)])
  }

  async clear(id: string): Promise<ShapingOverride | null> {
    await this.#client.command(['DEL', `${this.#prefix}hits:${id}`])
    const held = (await this.#client.command(['HGET', this.#overrides, id])) as string | null
    if (held === null) return null
    await this.#swap(id, held, '')
    return JSON.parse(held) as ShapingOverride
  }

  async poll(now: number): Promise<ShapingOverride[]> {
    const flat = (await this.#client.command(['HGETALL', this.#overrides])) as string[]
    const all: ShapingOverride[] = []
    for (let i = 1; i < flat.length; i += 2) {
      const data = flat[i] as string
      const o = JSON.parse(data) as ShapingOverride
      // a host that re-fired the rule meanwhile wrote other data, which stays
      if (forgotten(o, now)) await this.#swap(o.id, data, '')
      all.push(o)
    }
    return all
  }

  end(): Promise<void> {
    return this.#client.close()
  }
}

/** The cluster backend on Redis or Valkey (one endpoint: no Cluster or Sentinel). */
export class RedisShapingBackend extends ClusterShapingBackend {
  constructor(options: RedisShapingOptions) {
    super(new RedisShapingStore(options), options)
  }
}

export function createRedisShapingBackend(options: RedisShapingOptions): RedisShapingBackend {
  return new RedisShapingBackend(options)
}
