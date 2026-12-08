import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

export interface WalOptions {
  readonly dir: string
  /** A segment file is closed and a new one started once it would pass this size. */
  readonly segmentBytes: number
  /** Bytes kept on disk across segments; an append past it is refused. */
  readonly maxBytes: number
  /** Written data is fsynced at most this long after the write; 0 never fsyncs. */
  readonly fsyncMs: number
  /** The readers (sinks), each with its own acknowledged position. */
  readonly readers: readonly string[]
}

/** A place in the log: a segment number and a byte offset in it. */
export interface WalPosition {
  readonly segment: number
  readonly offset: number
}

/** Whole lines read from one reader's position; `end` is where the reader stands once it acknowledges them. */
export interface WalRead {
  readonly ndjson: string
  readonly count: number
  readonly end: WalPosition
}

const SEGMENT = /^(\d{16})\.ndjson$/
const CURSOR = /^cursor-(.+)\.json$/
const segmentName = (n: number) => `${String(n).padStart(16, '0')}.ndjson`
const cursorName = (reader: string) => `cursor-${reader}.json`
const LF = 0x0a

/**
 * The event write-ahead log: NDJSON segment files, appended to with one synchronous write per batch of events, so an
 * event survives a process crash as soon as `append` returns; fsyncs are batched every `fsyncMs`, so a power loss can
 * lose at most that much. Each reader keeps a cursor file; a segment is removed once every reader has passed it.
 */
export class EventWal {
  readonly #o: WalOptions
  /** Segment number → size in bytes, oldest first. */
  readonly #sizes = new Map<number, number>()
  readonly #cursors = new Map<string, WalPosition>()
  #current = 0
  #fd = -1
  /** Rotated-out descriptors that wait for their fsync before they are closed. */
  #retired: number[] = []
  #total = 0
  #dirty = false
  #timer: NodeJS.Timeout | null = null
  #waiters = new Set<() => void>()

  private constructor(o: WalOptions) {
    this.#o = o
  }

  /** Opens (or creates) the log in `dir`, cutting a torn last line a crash left behind. */
  static async open(o: WalOptions): Promise<EventWal> {
    const wal = new EventWal(o)
    await wal.#load()
    return wal
  }

  async #load(): Promise<void> {
    const o = this.#o
    await fsp.mkdir(o.dir, { recursive: true })
    const names = await fsp.readdir(o.dir)
    const segments = names
      .map((n) => SEGMENT.exec(n)?.[1])
      .filter((n) => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b)
    for (const n of segments) this.#sizes.set(n, (await fsp.stat(this.#path(n))).size)
    this.#current = segments.at(-1) ?? 1
    const last = this.#path(this.#current)
    const size = await wholeLines(last)
    this.#sizes.set(this.#current, size)
    this.#fd = fs.openSync(last, 'a')
    for (const s of this.#sizes.values()) this.#total += s
    const first = segments[0] ?? 1
    for (const reader of o.readers) {
      const saved = await readCursor(path.join(o.dir, cursorName(reader)))
      const at =
        saved && this.#sizes.has(saved.segment)
          ? { segment: saved.segment, offset: Math.min(saved.offset, this.#sizes.get(saved.segment) as number) }
          : { segment: first, offset: 0 }
      this.#cursors.set(reader, this.#normalize(at))
    }
    // a sink taken out of the config must not hold segments forever
    for (const n of names) {
      const reader = CURSOR.exec(n)?.[1]
      if (reader !== undefined && !o.readers.includes(reader)) await fsp.rm(path.join(o.dir, n), { force: true })
    }
    await this.#collect()
  }

  #path(segment: number): string {
    return path.join(this.#o.dir, segmentName(segment))
  }

  /** Bytes on disk across segments. */
  get size(): number {
    return this.#total
  }

  /**
   * Appends NDJSON lines (each ending in LF) in one write. False, and nothing written, when the log would pass
   * `maxBytes`: the caller counts the events as dropped.
   */
  append(ndjson: string): boolean {
    const bytes = Buffer.from(ndjson)
    if (this.#total + bytes.length > this.#o.maxBytes) return false
    const size = this.#sizes.get(this.#current) as number
    if (size > 0 && size + bytes.length > this.#o.segmentBytes) this.#rotate()
    const at = this.#sizes.get(this.#current) as number
    let done = 0
    try {
      while (done < bytes.length) done += fs.writeSync(this.#fd, bytes, done)
    } catch (err) {
      // a torn line would shift every later read: cut back to the last whole line (ENOSPC, EIO)
      if (done > 0) fs.ftruncateSync(this.#fd, at)
      throw err
    }
    this.#sizes.set(this.#current, at + bytes.length)
    this.#total += bytes.length
    this.#dirty = true
    if (this.#o.fsyncMs > 0 && this.#timer === null) {
      this.#timer = setTimeout(() => this.#sync(), this.#o.fsyncMs)
      this.#timer.unref()
    }
    for (const wake of this.#waiters) wake()
    this.#waiters.clear()
    return true
  }

  #rotate(): void {
    this.#retired.push(this.#fd)
    this.#current++
    this.#sizes.set(this.#current, 0)
    this.#fd = fs.openSync(this.#path(this.#current), 'a')
  }

  /** The batched fsync: the current segment and any rotated-out one, which is then closed. */
  #sync(): void {
    this.#timer = null
    if (!this.#dirty) return
    this.#dirty = false
    const retired = this.#retired
    this.#retired = []
    for (const fd of [...retired, this.#fd]) {
      fs.fsync(fd, () => {
        if (retired.includes(fd)) fs.close(fd, () => undefined)
      })
    }
  }

  /** Resolves on the next append, or at once when aborted. */
  wait(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve()
      const done = () => {
        this.#waiters.delete(done)
        signal.removeEventListener('abort', done)
        resolve()
      }
      this.#waiters.add(done)
      signal.addEventListener('abort', done, { once: true })
    })
  }

  /** Bytes `reader` has not acknowledged. */
  backlog(reader: string): number {
    const at = this.#cursors.get(reader) as WalPosition
    let n = -at.offset
    for (const [segment, size] of this.#sizes) if (segment >= at.segment) n += size
    return n
  }

  /**
   * Up to `maxEvents` whole lines and about `maxBytes` (at least one line) after `reader`'s position, from one
   * segment; null when the reader is at the end.
   */
  async read(reader: string, maxEvents: number, maxBytes: number): Promise<WalRead | null> {
    const at = this.#normalize(this.#cursors.get(reader) as WalPosition)
    if (at.offset >= (this.#sizes.get(at.segment) as number)) return null
    const fh = await fsp.open(this.#path(at.segment), 'r')
    try {
      const left = (this.#sizes.get(at.segment) as number) - at.offset
      for (let want = Math.min(maxBytes, left); ; want = Math.min(want * 2, left)) {
        const buf = Buffer.allocUnsafe(want)
        const { bytesRead } = await fh.read(buf, 0, want, at.offset)
        const data = buf.subarray(0, bytesRead)
        let end = 0
        let count = 0
        for (let i = data.indexOf(LF); i >= 0 && count < maxEvents; i = data.indexOf(LF, i + 1)) {
          end = i + 1
          count++
        }
        // a line longer than maxBytes: read on until it ends (every appended line ends in LF)
        if (count === 0) continue
        return { ndjson: data.toString('utf8', 0, end), count, end: { segment: at.segment, offset: at.offset + end } }
      }
    } finally {
      await fh.close()
    }
  }

  /** Records that `reader` holds everything up to `end`, and removes the segments no reader needs. */
  async ack(reader: string, end: WalPosition): Promise<void> {
    this.#cursors.set(reader, this.#normalize(end))
    const file = path.join(this.#o.dir, cursorName(reader))
    // a lost cursor write (power loss) only sends a batch again, so it is renamed into place but not fsynced
    await fsp.writeFile(`${file}.tmp`, JSON.stringify(end))
    await fsp.rename(`${file}.tmp`, file)
    await this.#collect()
  }

  /** A position at the end of a finished segment is the start of the next one. */
  #normalize(at: WalPosition): WalPosition {
    let p = at
    while (p.segment < this.#current && p.offset >= (this.#sizes.get(p.segment) as number))
      p = { segment: p.segment + 1, offset: 0 }
    return p
  }

  async #collect(): Promise<void> {
    const size = this.#sizes.get(this.#current) as number
    if (size > 0 && [...this.#cursors.values()].every((at) => at.segment === this.#current && at.offset === size)) {
      // every reader is at the end: a new segment lets the read one go, so `maxBytes` bounds only unsent events.
      // Its data was acknowledged, so it needs no fsync. (Truncating in place instead would let a cursor file not yet
      // rewritten point past events appended later.)
      const done = this.#fd
      this.#rotate()
      this.#retired.pop()
      fs.closeSync(done)
      for (const [reader] of this.#cursors) this.#cursors.set(reader, { segment: this.#current, offset: 0 })
    }
    let keep = this.#current
    for (const at of this.#cursors.values()) keep = Math.min(keep, at.segment)
    for (const [segment, size] of this.#sizes) {
      if (segment >= keep) break
      this.#sizes.delete(segment)
      this.#total -= size
      await fsp.rm(this.#path(segment), { force: true })
    }
  }

  /** Fsyncs and closes the log. */
  close(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    for (const fd of [...this.#retired, this.#fd]) {
      if (this.#o.fsyncMs > 0) fs.fsyncSync(fd)
      fs.closeSync(fd)
    }
    this.#retired = []
    for (const wake of this.#waiters) wake()
    this.#waiters.clear()
  }
}

/** The size of `file` (created when missing) without a torn last line, cut to it. */
async function wholeLines(file: string): Promise<number> {
  const fh = await fsp.open(file, 'a+')
  try {
    const { size } = await fh.stat()
    let end = size
    const chunk = Buffer.allocUnsafe(64 * 1024)
    while (end > 0) {
      const start = Math.max(0, end - chunk.length)
      const { bytesRead } = await fh.read(chunk, 0, end - start, start)
      const lf = chunk.subarray(0, bytesRead).lastIndexOf(LF)
      if (lf >= 0) {
        end = start + lf + 1
        break
      }
      end = start
    }
    if (end < size) await fh.truncate(end)
    return end
  } finally {
    await fh.close()
  }
}

async function readCursor(file: string): Promise<WalPosition | null> {
  try {
    const v = JSON.parse(await fsp.readFile(file, 'utf8')) as WalPosition
    return Number.isInteger(v.segment) && Number.isInteger(v.offset) ? v : null
  } catch {
    // no cursor yet, or one torn by a crash: the reader starts at the oldest segment and may send events again
    return null
  }
}
