import type { DatabaseSync } from 'node:sqlite'
import type { Cancellable } from '@haraka/core'
import { StoreError } from '@haraka/store'

export interface GroupCommitStats {
  commits: number
  calls: number
}

interface Waiter {
  readonly resolve: () => void
  readonly reject: (err: unknown) => void
}

interface Group {
  readonly waiters: Waiter[]
  /** The window closed while the previous group's sync ran: commit as soon as it ends. */
  due: boolean
}

/**
 * One writer per account file with group commit (08 §6.2). The first call of a group opens a transaction; every
 * call that arrives before the group closes runs in it, each in its own savepoint (`Tables.atomic`). The group
 * closes with one COMMIT, and its calls resolve only once that commit is durable: nothing is sent before it (trial
 * build RESULTS §3.2). Reads join the group too, so a read never reports state that a failed commit then loses.
 *
 * Without `sync`, COMMIT's own fsync is the durability point. With `sync` (a drive-cache flush, see
 * `createSqliteDriver`'s `fullfsync`), the calls resolve after it; the next group stays open meanwhile and commits
 * when it ends, so the loop keeps reading requests while the drive flushes and a group spans many socket reads. A
 * failed `sync` poisons the instance: the commit may be lost, so every later call fails until the file is reopened.
 */
export class GroupCommit {
  readonly db: DatabaseSync
  readonly windowMs: number
  readonly stats: GroupCommitStats = { commits: 0, calls: 0 }
  readonly #sync: (() => Promise<void>) | undefined
  #group: Group | null = null
  #syncing: Promise<void> | null = null
  #failed: StoreError | null = null

  constructor(db: DatabaseSync, windowMs = 2, sync?: () => Promise<void>) {
    this.db = db
    this.windowMs = windowMs
    this.#sync = sync
  }

  run<T>(fn: () => T, signal?: Cancellable): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.#failed) return Promise.reject(this.#failed)
    const group = this.#group ?? this.#open()
    this.stats.calls++
    let result: T
    try {
      result = fn()
    } catch (err) {
      return Promise.reject(err)
    }
    return new Promise<T>((resolve, reject) => {
      group.waiters.push({ resolve: () => resolve(result), reject })
    })
  }

  /**
   * The group stays open while calls keep arriving, one loop turn at a time, for at most `windowMs`. Requests from a
   * store-process socket arrive a buffer per turn (8 KiB on macOS), so closing on the first turn would commit them
   * a few at a time.
   */
  #open(): Group {
    this.db.exec('BEGIN IMMEDIATE')
    const group: Group = { waiters: [], due: false }
    this.#group = group
    const deadline = performance.now() + this.windowMs
    let seen = 0
    const tick = () => {
      if (group.waiters.length > seen && performance.now() < deadline) {
        seen = group.waiters.length
        setImmediate(tick)
      } else this.#close(group)
    }
    setImmediate(tick)
    return group
  }

  #close(group: Group): void {
    if (this.#group !== group) return
    if (this.#syncing) {
      group.due = true
      return
    }
    this.#group = null
    try {
      this.db.exec('COMMIT')
    } catch (cause) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      const err = new StoreError('STORE_UNAVAILABLE', 'commit failed', { cause, temporary: true })
      for (const w of group.waiters) w.reject(err)
      return
    }
    this.stats.commits++
    if (!this.#sync) {
      for (const w of group.waiters) w.resolve()
      return
    }
    this.#syncing = this.#sync().then(
      () => {
        for (const w of group.waiters) w.resolve()
      },
      (cause: unknown) => {
        this.#failed = new StoreError('STORE_UNAVAILABLE', 'fsync failed; reopen the store', { cause, temporary: true })
        for (const w of group.waiters) w.reject(this.#failed)
      },
    )
    void this.#syncing.then(() => {
      this.#syncing = null
      const next = this.#group
      if (next?.due) this.#close(next)
    })
  }

  /** Commits an open group now, without waiting for its sync (tests; `drain` for close). */
  flush(): void {
    const group = this.#group
    if (!group) return
    group.due = true
    this.#close(group)
  }

  /** Commits the open group and waits until every commit is durable (close). */
  async drain(): Promise<void> {
    for (;;) {
      this.flush()
      if (!this.#syncing) return
      await this.#syncing
      await new Promise<void>((r) => setImmediate(r))
    }
  }
}
