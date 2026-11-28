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

/**
 * One writer per account file with group commit (08 §6.2). The first call of a group opens a transaction; every
 * call that arrives before the group closes runs in it, each in its own savepoint (`Tables.atomic`). The group
 * closes with one COMMIT, one fsync, and only then do its calls resolve:
 * nothing is sent before COMMIT (trial build RESULTS §3.2). Reads join the group too, so a read never reports state
 * that a failed COMMIT then loses.
 */
export class GroupCommit {
  readonly db: DatabaseSync
  readonly windowMs: number
  readonly stats: GroupCommitStats = { commits: 0, calls: 0 }
  #group: Waiter[] | null = null

  constructor(db: DatabaseSync, windowMs = 2) {
    this.db = db
    this.windowMs = windowMs
  }

  run<T>(fn: () => T, signal?: Cancellable): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    const group = this.#group ?? this.#open()
    this.stats.calls++
    let result: T
    try {
      result = fn()
    } catch (err) {
      return Promise.reject(err)
    }
    return new Promise<T>((resolve, reject) => {
      group.push({ resolve: () => resolve(result), reject })
    })
  }

  /**
   * The group stays open while calls keep arriving, one loop turn at a time, for at most `windowMs`. Requests from a
   * store-process socket arrive a buffer per turn (8 KiB on macOS), so closing on the first turn would commit them
   * a few at a time.
   */
  #open(): Waiter[] {
    this.db.exec('BEGIN IMMEDIATE')
    const group: Waiter[] = []
    this.#group = group
    const deadline = performance.now() + this.windowMs
    let seen = 0
    const tick = () => {
      if (group.length > seen && performance.now() < deadline) {
        seen = group.length
        setImmediate(tick)
      } else this.#commit(group)
    }
    setImmediate(tick)
    return group
  }

  #commit(group: Waiter[]): void {
    if (this.#group !== group) return
    this.#group = null
    try {
      this.db.exec('COMMIT')
    } catch (cause) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      const err = new StoreError('STORE_UNAVAILABLE', 'commit failed', { cause, temporary: true })
      for (const w of group) w.reject(err)
      return
    }
    this.stats.commits++
    for (const w of group) w.resolve()
  }

  /** Commits an open group now (close, tests). */
  flush(): void {
    if (this.#group) this.#commit(this.#group)
  }
}
