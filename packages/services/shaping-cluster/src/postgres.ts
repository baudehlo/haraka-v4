import { createLogger, type Logger } from '@haraka/core'
import {
  fireOverride,
  forgotten,
  overrideId,
  type ShapingBackend,
  type ShapingEvent,
  type ShapingOverride,
} from '@haraka/outbound'
import pg from 'pg'

export interface PostgresShapingOptions {
  /** `postgres://user:pass@host:port/db`; or give `pool.connectionString`. */
  readonly url?: string
  /** Passed to `pg.Pool`; `types` and `options` are the backend's. */
  readonly pool?: pg.PoolConfig
  /** The schema of its two tables (default `haraka_shaping`): lower case, no quoting needed. */
  readonly schema?: string
  /** How often the live overrides are read (default 1 s): how long another host's backoff takes to arrive here. */
  readonly pollMs?: number
  readonly now?: () => number
  readonly log?: Logger
}

const SAFE_NAME = /^[a-z_][a-z0-9_]{0,62}$/
/** SQLSTATEs of two hosts creating the same object at once, and of YugabyteDB's conflicting DDL (40001). */
const RACED = new Set(['23505', '42P06', '42P07', '42710', '40001', '40P01'])
/** For pg 'error' events of idle clients: the next query reconnects, and fails itself if it cannot. */
const ignore = () => {}
const INT8 = 20
/** Matches older than this are deleted whatever their rule's window: no shipped or sane window is longer. */
const MAX_WINDOW_MS = 86_400_000
const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: string) =>
    oid === INT8 ? Number : pg.types.getTypeParser(oid, format as 'text')) as pg.CustomTypesConfig['getTypeParser'],
}

/**
 * `hits` holds one row per reported match, `overrides` one row per override id (kept one duration past its end, for
 * escalation). Both stay small: matches leave once their window passes or their rule fires.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hits (
  key text NOT NULL,
  at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_key ON hits (key ASC, at);
CREATE INDEX IF NOT EXISTS hits_at ON hits (at ASC);
CREATE TABLE IF NOT EXISTS overrides (
  id text PRIMARY KEY,
  data text NOT NULL,
  expires_at bigint NOT NULL
);
`

/**
 * The shaping coordinator for a cluster: every host's supervisor (or single process) reports matches into Postgres or
 * YugabyteDB and reads the live overrides back, so a provider throttling one host's IPs slows the whole cluster.
 *
 * Counting is approximate by design: two hosts reporting at the same moment may each miss the other's uncommitted
 * match, so a rule can fire one match late. Overrides are read by polling (`pollMs`): the table holds a handful of
 * rows, a poll costs one index scan, and it needs no `LISTEN`/`NOTIFY` (one lock for every notifying commit, and
 * missing from YugabyteDB). A host that cannot reach the database keeps its last overrides until they end, and its
 * reports are logged and dropped.
 */
export class PostgresShapingBackend implements ShapingBackend {
  /**
   * Resolves once the tables exist and the first read is done; rejects when the database is unreachable then, and the
   * backend keeps trying.
   */
  readonly ready: Promise<void>
  readonly #pool: pg.Pool
  readonly #now: () => number
  readonly #log: Logger
  readonly #subs = new Set<(o: readonly ShapingOverride[]) => void>()
  readonly #pending = new Set<Promise<void>>()
  #live: readonly ShapingOverride[] = []
  #shown = '[]'
  #timer: NodeJS.Timeout | undefined
  #closed = false
  #ended: Promise<void> = Promise.resolve()
  readonly #schema: string
  #made: Promise<void> | undefined

  constructor(options: PostgresShapingOptions) {
    const schema = options.schema ?? 'haraka_shaping'
    if (!SAFE_NAME.test(schema)) throw new Error(`shaping schema name ${schema} is not [a-z_0-9]`)
    this.#now = options.now ?? Date.now
    this.#log = (options.log ?? createLogger({ sinks: [] }, { scope: 'boot' })).child({ origin: 'shaping' })
    this.#pool = new pg.Pool({
      max: 2,
      connectionString: options.url,
      ...options.pool,
      types,
      options: `-c search_path=${schema}`,
    })
    this.#pool.on('error', ignore)
    const pollMs = options.pollMs ?? 1000
    this.#schema = schema
    this.ready = this.#refresh()
    this.ready.catch(ignore)
    this.#timer = setInterval(() => this.#track(this.#refresh()), pollMs)
    this.#timer.unref()
  }

  /** Creates the tables once; after a failure (database away) the next call tries again. */
  #tables(): Promise<void> {
    this.#made ??= (async () => {
      const client = await this.#pool.connect()
      try {
        // hosts starting together race to create the same objects; IF NOT EXISTS does not cover that, so the loser
        // runs again and finds them made
        for (let attempt = 0; ; attempt++) {
          try {
            await client.query(`CREATE SCHEMA IF NOT EXISTS ${this.#schema}`)
            await client.query(SCHEMA)
            return
          } catch (err) {
            if (attempt >= 3 || !RACED.has(String((err as { code?: unknown }).code))) throw err
          }
        }
      } finally {
        client.release()
      }
    })().catch((err: unknown) => {
      this.#made = undefined
      throw err
    })
    return this.#made
  }

  #track(p: Promise<void>): void {
    const run = p.catch((err: unknown) => this.#log.warn(`shaping database: ${(err as Error).message}`))
    this.#pending.add(run)
    void run.finally(() => this.#pending.delete(run))
  }

  report(e: ShapingEvent): void {
    if (this.#closed) return
    this.#track(this.#report(e))
  }

  async #report(e: ShapingEvent): Promise<void> {
    await this.#tables()
    const now = this.#now()
    const key = overrideId(e)
    const client = await this.#pool.connect()
    let fired = false
    try {
      await client.query('BEGIN')
      await client.query('DELETE FROM hits WHERE key = $1 AND at <= $2', [key, now - e.windowMs])
      await client.query('INSERT INTO hits (key, at) VALUES ($1, $2)', [key, now])
      const { rows } = await client.query<{ n: number }>('SELECT count(*) AS n FROM hits WHERE key = $1', [key])
      if (Number(rows[0]?.n) >= e.threshold) {
        await client.query('DELETE FROM hits WHERE key = $1', [key])
        // the row lock serialises two hosts firing the same rule, so escalation counts each firing once
        const prev = await client.query<{ data: string }>('SELECT data FROM overrides WHERE id = $1 FOR UPDATE', [key])
        const before = prev.rows[0] ? (JSON.parse(prev.rows[0].data) as ShapingOverride) : undefined
        const o = fireOverride(e, before, now)
        await client.query(
          `INSERT INTO overrides (id, data, expires_at) VALUES ($1, $2, $3)
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
          [o.id, JSON.stringify(o), o.expiresAt],
        )
        fired = true
      }
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(ignore)
      throw err
    } finally {
      client.release()
    }
    if (fired) await this.#refresh()
  }

  /** Reads the live overrides, drops forgotten ones and old matches, and tells subscribers when the list changed. */
  async #refresh(): Promise<void> {
    if (this.#closed) return
    await this.#tables()
    const now = this.#now()
    const { rows } = await this.#pool.query<{ data: string }>('SELECT data FROM overrides')
    const all = rows.map((r) => JSON.parse(r.data) as ShapingOverride)
    for (const o of all.filter((x) => forgotten(x, now)))
      await this.#pool.query('DELETE FROM overrides WHERE id = $1 AND expires_at = $2', [o.id, o.expiresAt])
    await this.#pool.query('DELETE FROM hits WHERE at < $1', [now - MAX_WINDOW_MS])
    const live = all.filter((o) => o.expiresAt > now).sort((a, b) => (a.id < b.id ? -1 : 1))
    const shown = JSON.stringify(live)
    this.#live = live
    if (shown === this.#shown || this.#closed) return
    this.#shown = shown
    for (const fn of this.#subs) fn(live)
  }

  overrides(): readonly ShapingOverride[] {
    const now = this.#now()
    return this.#live.filter((o) => o.expiresAt > now)
  }

  async set(o: ShapingOverride): Promise<void> {
    await this.#logged(async () => {
      await this.#tables()
      await this.#pool.query(
        `INSERT INTO overrides (id, data, expires_at) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
        [o.id, JSON.stringify(o), o.expiresAt],
      )
      await this.#refresh()
    })
  }

  async clear(id: string): Promise<boolean> {
    return this.#logged(async () => {
      await this.#tables()
      await this.#pool.query('DELETE FROM hits WHERE key = $1', [id])
      const { rows } = await this.#pool.query<{ expires_at: number }>(
        'DELETE FROM overrides WHERE id = $1 RETURNING expires_at',
        [id],
      )
      await this.#refresh()
      return (rows[0]?.expires_at ?? 0) > this.#now()
    })
  }

  /** An operator's change: the caller hears of a failure, and so does the log (the supervisor's caller does not). */
  async #logged<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (err) {
      this.#log.warn(`shaping database: ${(err as Error).message}`)
      throw err
    }
  }

  subscribe(fn: (o: readonly ShapingOverride[]) => void): () => void {
    this.#subs.add(fn)
    return () => this.#subs.delete(fn)
  }

  /** Stops polling; `ended` resolves once the reports in flight are written and the connections are closed. */
  close(): void {
    if (this.#closed) return
    this.#closed = true
    clearInterval(this.#timer)
    this.#subs.clear()
    this.#ended = Promise.allSettled([this.ready, ...this.#pending]).then(() => this.#pool.end())
  }

  get ended(): Promise<void> {
    return this.#ended
  }
}

export function createPostgresShapingBackend(options: PostgresShapingOptions): PostgresShapingBackend {
  return new PostgresShapingBackend(options)
}
