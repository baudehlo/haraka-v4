import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AccountId } from '@haraka/core'
import {
  type AccountDriver,
  type DriverCapabilities,
  type EngineOptions,
  engineDriver,
  type MailStoreDriver,
  normalizeMailboxName,
  StoreEngine,
  StoreError,
  type VerifyReport,
} from '@haraka/store'
import { GroupCommit, type GroupCommitStats } from './group-commit.ts'
import { MIGRATIONS, SCHEMA_VERSION } from './schema.ts'
import { SqliteTables } from './tables.ts'

export interface SqliteDriverOptions extends EngineOptions {
  /** One file per account under here (08 §11.2). */
  readonly dir: string
  readonly pageSize?: number
  /** Longest a group waits for more calls (store.ini `limits.group_commit_window`). */
  readonly groupCommitMs?: number
  /**
   * Durable past the drive cache. On macOS fsync stops at the drive cache (trial build §4.3); F_FULLFSYNC flushes it
   * and costs ~5 ms, and concurrent ones serialize on the device. So a COMMIT keeps its plain fsync and then waits
   * for one F_FULLFSYNC (libuv's fsync on macOS) of a barrier file, shared by every account file of this driver and
   * run off the loop; the drive-cache flush covers every file already fsynced. Off: plain fsync only.
   */
  readonly fullfsync?: boolean
  /** A store process serves only the accounts it owns (sharding by account hash). */
  readonly owns?: (account: AccountId) => boolean
}

export interface SqliteDriver extends MailStoreDriver {
  /** Group-commit counters per open account, for measurements. */
  stats(): GroupCommitStats
}

export const SQLITE_CAPABILITIES: DriverCapabilities = {
  acl: true,
  metadata: true,
  queryKeys: ['all', 'uid', 'flag', 'size', 'date', 'age', 'text', 'header', 'modseq', 'emailId', 'threadId'],
  sortInDriver: true,
  saveDate: true,
}

export function accountHash(account: AccountId): string {
  return createHash('sha256').update(account).digest('hex')
}

/** `<dir>/<2 hex of sha256>/<hex of the name>.sqlite`: reversible and safe on case-insensitive file systems. */
export function accountFile(dir: string, account: AccountId): string {
  return path.join(dir, accountHash(account).slice(0, 2), `${Buffer.from(account).toString('hex')}.sqlite`)
}

interface Open {
  readonly db: DatabaseSync
  readonly gc: GroupCommit
  readonly engine: StoreEngine
  close(): Promise<void>
}

function openDb(file: string, opts: SqliteDriverOptions): DatabaseSync {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
  if (opts.fullfsync) db.exec('PRAGMA fullfsync = ON; PRAGMA checkpoint_fullfsync = ON')
  return db
}

/**
 * A drive-cache flush shared by every caller: a caller is covered by a flush that starts after its call, so callers
 * that arrive while one runs share the next. It rewrites one byte of `file` and fsyncs it on libuv's thread pool.
 */
export function createBarrier(file: string): { flush(): Promise<void>; close(): Promise<void> } {
  let handle: fs.promises.FileHandle | null = null
  let running: Promise<void> | null = null
  let queued: Promise<void> | null = null
  const once = async () => {
    handle ??= await fs.promises.open(file, 'w')
    await handle.write(ZERO, 0, 1, 0)
    await handle.sync()
  }
  const start = (): Promise<void> => {
    queued = null
    const run = once().finally(() => {
      if (running === run) running = null
    })
    running = run
    return run
  }
  return {
    flush() {
      if (queued) return queued
      if (!running) return start()
      queued = running.then(start, start)
      return queued
    },
    async close() {
      await Promise.allSettled([running, queued])
      await handle?.close()
      handle = null
    },
  }
}

const ZERO = new Uint8Array(1)

const versionOf = (db: DatabaseSync) =>
  Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)

/** Brings one file to SCHEMA_VERSION in one transaction; refuses a newer file. Returns the version found. */
export function migrateDb(db: DatabaseSync): number {
  const found = versionOf(db)
  if (found > SCHEMA_VERSION)
    throw new StoreError('STORE_SCHEMA', `store schema ${found} is newer than this server (${SCHEMA_VERSION})`)
  if (found === SCHEMA_VERSION) return found
  db.exec('BEGIN IMMEDIATE')
  try {
    for (let v = found; v < SCHEMA_VERSION; v++) db.exec(MIGRATIONS[v] as string)
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw new StoreError('STORE_SCHEMA', `migration from ${found} failed`, { cause: err })
  }
  return found
}

function fsyncDir(dir: string): void {
  const fd = fs.openSync(dir, 'r')
  try {
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

/** The in-process store-sqlite driver: what a store process runs, and what nodes=0 and tests run directly. */
export function createSqliteDriver(opts: SqliteDriverOptions): SqliteDriver {
  const pageSize = opts.pageSize ?? 500
  const open = new Map<AccountId, Open>()
  const shared = opts.fullfsync ? createBarrier(path.join(opts.dir, '.fullfsync')) : null
  const barrier = shared ? () => shared.flush() : null
  const owns = opts.owns ?? (() => true)

  const check = (account: AccountId) => {
    if (!owns(account)) throw new StoreError('STORE_UNAVAILABLE', `account ${account} belongs to another store process`)
  }

  const get = (account: AccountId): Open => {
    const cached = open.get(account)
    if (cached) return cached
    const file = accountFile(opts.dir, account)
    if (!fs.existsSync(file)) throw new StoreError('STORE_NO_MAILBOX', `account ${account} does not exist`)
    const db = openDb(file, opts)
    migrateDb(db)
    // checkpoint_fullfsync stays on: a checkpoint must reach the platter before the WAL it copied is reused.
    if (barrier) db.exec('PRAGMA fullfsync = OFF')
    const gc = new GroupCommit(db, opts.groupCommitMs ?? 2, barrier ?? undefined)
    const entry: Open = {
      db,
      gc,
      engine: new StoreEngine(account, new SqliteTables(db), opts),
      async close() {
        await gc.drain()
        db.close()
      },
    }
    open.set(account, entry)
    return entry
  }

  const accountDriver = (account: AccountId, o: Open): AccountDriver => {
    const base = engineDriver(o.engine, { run: (fn, signal) => o.gc.run(fn, signal), pageSize })
    return {
      ...base,
      async verify(signal) {
        const report = await base.verify(signal)
        const problems: VerifyReport['problems'][number][] = [...report.problems]
        const integrity = await o.gc.run(
          () => o.db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[],
        )
        for (const r of integrity)
          if (r.integrity_check !== 'ok')
            problems.push({ code: 'sqlite-integrity', detail: `${account}: ${r.integrity_check}` })
        const fk = await o.gc.run(() => o.db.prepare('PRAGMA foreign_key_check').all())
        if (fk.length) problems.push({ code: 'sqlite-foreign-key', detail: `${account}: ${JSON.stringify(fk)}` })
        return { ok: problems.length === 0, problems }
      },
    }
  }

  const close = async (account: AccountId) => {
    const o = open.get(account)
    if (!o) return
    open.delete(account)
    await o.close()
  }

  async function* files(): AsyncGenerator<{ account: AccountId; file: string }> {
    if (!fs.existsSync(opts.dir)) return
    for (const shard of (await fs.promises.readdir(opts.dir)).sort()) {
      if (!/^[0-9a-f]{2}$/.test(shard)) continue
      for (const name of (await fs.promises.readdir(path.join(opts.dir, shard))).sort()) {
        const m = /^([0-9a-f]*)\.sqlite$/.exec(name)
        if (!m) continue
        const account = Buffer.from(m[1] as string, 'hex').toString() as AccountId
        if (owns(account)) yield { account, file: path.join(opts.dir, shard, name) }
      }
    }
  }

  return {
    name: 'sqlite',
    capabilities: SQLITE_CAPABILITIES,
    async open(account, signal) {
      signal?.throwIfAborted()
      check(account)
      return accountDriver(account, get(account))
    },
    async createAccount(account, init, signal) {
      signal?.throwIfAborted()
      check(account)
      for (const mb of init.mailboxes) normalizeMailboxName(mb.name)
      const file = accountFile(opts.dir, account)
      if (fs.existsSync(file)) throw new StoreError('STORE_EXISTS', `account ${account} exists`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      // built under a temporary name and renamed: an account file exists only complete
      const tmp = `${file}.tmp`
      fs.rmSync(tmp, { force: true })
      const db = openDb(tmp, opts)
      try {
        migrateDb(db)
        const tables = new SqliteTables(db)
        db.prepare(
          'INSERT INTO account (id, name, modseq, uidvalidity, trimmed_below, next_mailbox, storage, messages) VALUES (1, ?, 0, 0, 1, 1, 0, 0)',
        ).run(account)
        new StoreEngine(account, tables, opts).init(init.mailboxes)
        db.exec('PRAGMA journal_mode = DELETE')
      } finally {
        db.close()
      }
      fs.renameSync(tmp, file)
      fsyncDir(path.dirname(file))
    },
    async deleteAccount(account, signal) {
      signal?.throwIfAborted()
      check(account)
      await close(account)
      const file = accountFile(opts.dir, account)
      for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true })
    },
    async *accounts(signal) {
      let page: AccountId[] = []
      for await (const { account } of files()) {
        signal?.throwIfAborted()
        page.push(account)
        if (page.length === pageSize) {
          yield page
          page = []
        }
      }
      if (page.length) yield page
    },
    async migrate(signal) {
      let from = SCHEMA_VERSION
      for await (const { account, file } of files()) {
        signal?.throwIfAborted()
        if (open.has(account)) continue
        const db = openDb(file, opts)
        try {
          from = Math.min(from, migrateDb(db))
        } finally {
          db.close()
        }
      }
      return { from, to: SCHEMA_VERSION }
    },
    stats() {
      const total = { commits: 0, calls: 0 }
      for (const o of open.values()) {
        total.commits += o.gc.stats.commits
        total.calls += o.gc.stats.calls
      }
      return total
    },
    async close() {
      for (const account of [...open.keys()]) await close(account)
      await shared?.close()
    },
  }
}
