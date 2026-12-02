import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { type Cancellable, retryBusy } from '@haraka/core'
import { DirectoryError } from './errors.ts'
import type { SqlDb, SqlRow, SqlValue } from './sql-db.ts'

const CONFLICT = new Set([1555, 2067])
const REFERENCE = 787

function mapError(err: unknown): unknown {
  const code = (err as { errcode?: number }).errcode
  if (code === undefined) return err
  if (CONFLICT.has(code)) return new DirectoryError('DIRECTORY_CONFLICT', 'already exists', { cause: err })
  if (code === REFERENCE) return new DirectoryError('DIRECTORY_INVALID', 'refers to a missing entry', { cause: err })
  if ((code & 0xff) === 5 || (code & 0xff) === 6) {
    return new DirectoryError('DIRECTORY_UNAVAILABLE', 'database is busy', { cause: err })
  }
  return new DirectoryError('DIRECTORY_UNAVAILABLE', (err as Error).message, { cause: err, temporary: false })
}

/** Cached SELECT results per connection; past it the cache starts over. */
const READS_CACHED = 2000

const check = (signal: Cancellable) => {
  if (signal?.aborted) throw signal.reason
}

/**
 * node:sqlite in this process. Directory statements are indexed point reads of a few rows (tens of µs), so they run
 * here instead of in a store process (docs/s-auth/DECISIONS.md D3). One connection; transactions are serialised.
 */
export function openSqliteDb(path: string): SqlDb {
  const db = new DatabaseSync(path)
  // busy_timeout first: workers opening a new directory together race for the WAL switch
  db.exec('PRAGMA busy_timeout = 5000')
  retryBusy(() => db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL'))
  const statements = new Map<string, StatementSync>()
  const prepare = (sql: string) => {
    let s = statements.get(sql)
    if (!s) {
      s = db.prepare(sql.replace(/\$(\d+)/g, '?$1'))
      statements.set(sql, s)
    }
    return s
  }
  const all = (sql: string, params: readonly SqlValue[] = [], signal?: Cancellable): readonly SqlRow[] => {
    check(signal)
    try {
      return prepare(sql).all(...(params as SQLInputValue[])) as SqlRow[]
    } catch (err) {
      throw mapError(err)
    }
  }
  const run = (sql: string, params: readonly SqlValue[] = [], signal?: Cancellable): number => {
    check(signal)
    try {
      return Number(prepare(sql).run(...(params as SQLInputValue[])).changes)
    } catch (err) {
      throw mapError(err)
    }
  }
  // Delivery reads the same rows again and again (domain, principal, emails, memberships: ~30 reads per message), so
  // SELECTs are answered from memory until the file changes: `data_version` moves when another connection (another
  // worker, the CLI) commits, and this connection's own statements clear the cache (docs/p-perf/DECISIONS.md P27).
  const dataVersion = db.prepare('PRAGMA data_version')
  const reads = new Map<string, readonly SqlRow[]>()
  let readsAt: unknown = null
  // the version is read once per loop turn: a commit elsewhere within the turn is seen at the next one, as if this
  // read had run a moment earlier
  let versionChecked = false
  const cachedAll = (sql: string, params: readonly SqlValue[] = [], signal?: Cancellable): readonly SqlRow[] => {
    if (!/^\s*select\b/i.test(sql)) {
      reads.clear()
      return all(sql, params, signal)
    }
    check(signal)
    if (!versionChecked) {
      versionChecked = true
      setImmediate(() => {
        versionChecked = false
      })
      const version = (dataVersion.get() as { data_version: unknown }).data_version
      if (version !== readsAt) {
        reads.clear()
        readsAt = version
      }
    }
    const key = `${sql}\0${JSON.stringify(params)}`
    let rows = reads.get(key)
    if (!rows) {
      rows = all(sql, params, signal)
      if (reads.size >= READS_CACHED) reads.clear()
      reads.set(key, rows)
    }
    return rows
  }
  const write = (sql: string, params: readonly SqlValue[] = [], signal?: Cancellable): number => {
    reads.clear()
    return run(sql, params, signal)
  }
  let tail: Promise<unknown> = Promise.resolve()
  /** Runs `fn` after every earlier queued operation; a transaction holds the queue until it ends. */
  const queued = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const result = tail.then(fn)
    tail = result.catch(() => {})
    return result
  }
  const inTx: SqlDb = {
    dialect: 'sqlite',
    all: async (sql, params, signal) => all(sql, params, signal),
    run: async (sql, params, signal) => write(sql, params, signal),
    transaction: (fn) => fn(inTx),
    close: async () => {},
  }
  return {
    dialect: 'sqlite',
    all: (sql, params, signal) => queued(() => cachedAll(sql, params, signal)),
    run: (sql, params, signal) => queued(() => write(sql, params, signal)),
    transaction: (fn, signal) =>
      queued(async () => {
        check(signal)
        run('BEGIN IMMEDIATE')
        try {
          const value = await fn(inTx)
          run('COMMIT')
          return value
        } catch (err) {
          run('ROLLBACK')
          throw err
        } finally {
          reads.clear()
        }
      }),
    close: () =>
      queued(() => {
        if (db.isOpen) db.close()
      }),
  }
}
