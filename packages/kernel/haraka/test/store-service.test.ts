import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { createConfigLoader } from '@haraka/config'
import { type AccountId, createLogger, type MailboxId } from '@haraka/core'
import { type ChangeBeacon, type StoreService, storeServiceRef } from '@haraka/store'
import { createFts5SearchIndex } from '@haraka/search-fts5'
import { startSharedStore, unixSocketPathMax } from '../src/store-service.ts'
import { start } from './support.ts'

const quiet = createLogger({ sinks: [] }, { scope: 'supervisor' })
const pipes = () => process.getActiveResourcesInfo().filter((r) => r === 'PipeWrap').length

describe('store service in store processes', () => {
  it('drain closes its store client and stops the processes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-store-service-'))
    try {
      const before = pipes()
      const s = await start({
        services: ['store'],
        store: {
          main: { driver: 'sqlite', blob: 'memory', search: 'none' },
          sqlite: { dir: path.join(dir, 'accounts') },
          processes: { count: 1 },
        },
      })
      await s.server.services.get(storeServiceRef).ensureAccount('alice' as AccountId)
      assert.ok(pipes() > before)
      await s.stop()
      // a destroyed socket and an exited child's IPC pipe release their handles on a later loop turn
      for (let i = 0; i < 100 && pipes() > before; i++) await new Promise((r) => setTimeout(r, 20))
      assert.equal(pipes(), before)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('store sockets', () => {
  it('refuses a socket path longer than the system allows, naming it and the limit', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-long-sock-'))
    const socketDir = path.join(dir, 'x'.repeat(110))
    const store = {
      main: { driver: 'sqlite', blob: 'memory', search: 'none' },
      sqlite: { dir: path.join(dir, 'accounts') },
      processes: { count: 1, socket_dir: socketDir },
    }
    try {
      await assert.rejects(
        start({ services: ['store'], store }),
        (err: Error) =>
          err.message.includes(path.join(socketDir, 'store-0.sock')) &&
          /over this system's limit of 10[48]/.test(err.message),
      )
      await assert.rejects(
        startSharedStore(
          createConfigLoader(
            { kind: 'objects', objects: { store }, env: false },
            createLogger({ sinks: [] }, { scope: 'config' }),
          ),
          dir,
          quiet,
        ),
        /socket_dir: socket path .*store-0\.sock is \d+ bytes/,
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    assert.deepEqual([unixSocketPathMax('linux'), unixSocketPathMax('darwin')], [108, 104])
  })
})

describe('a supervisor shares one store between its workers (smtp.ini nodes > 0)', () => {
  const loader = (store: Record<string, unknown>) =>
    createConfigLoader(
      { kind: 'objects', objects: { store }, env: false },
      createLogger({ sinks: [] }, { scope: 'config' }),
    )

  it('refuses a store each worker would hold alone', async () => {
    await assert.rejects(
      startSharedStore(loader({ main: { driver: 'memory' } }), os.tmpdir(), quiet),
      /driver = memory/,
    )
    await assert.rejects(
      startSharedStore(loader({ main: { driver: 'sqlite' }, processes: { count: 0 } }), os.tmpdir(), quiet),
      /count = 0/,
    )
  })

  it('with FTS5 the supervisor indexes what every worker commits, in one search process', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-shared-fts-'))
    const store = {
      main: { driver: 'sqlite', blob: 'fs', search: 'fts5' },
      sqlite: { dir: path.join(dir, 'accounts') },
      fs: { dir: path.join(dir, 'blobs') },
      search: { dir: path.join(dir, 'search') },
      processes: { count: 1, socket_dir: path.join(dir, 's') },
    }
    const shared = await startSharedStore(loader(store), dir, quiet)
    const workers: Awaited<ReturnType<typeof start>>[] = []
    const reader = createFts5SearchIndex({ dir: path.join(dir, 'search') })
    try {
      const children = () => process.getActiveResourcesInfo().filter((r) => r === 'ProcessWrap').length
      const before = children()
      process.env.HARAKA_WORKER = '1'
      try {
        for (let i = 0; i < 2; i++) workers.push(await start({ services: ['store'], store }))
      } finally {
        delete process.env.HARAKA_WORKER
      }
      const alice = 'alice' as AccountId
      const stores = workers.map((w) => w.server.services.get(storeServiceRef)) as [StoreService, StoreService]
      await stores[0].ensureAccount(alice)
      let highest = 0n
      for (const [i, svc] of stores.entries()) {
        const s = await svc.open(alice)
        const inbox = (await s.mailboxes()).find((m) => m.name === 'INBOX')?.id as MailboxId
        const blob = s.blobWriter()
        await blob.write(Buffer.from(`Subject: worker ${i}\r\n\r\nzebracrossing\r\n`))
        highest = (
          await s.append(inbox, [{ blob: await blob.commit(), flags: [], internalDate: Date.now() }], {
            protocol: 'imap',
            session: null,
          })
        ).modseq
        await s.close()
      }
      for (let i = 0; i < 500 && (await reader.watermark(alice)) < highest; i++)
        await new Promise((r) => setTimeout(r, 20))
      assert.equal(await reader.watermark(alice), highest)
      // the supervisor's search process; a worker forks its own only to answer a search
      assert.equal(children(), before + 1)
    } finally {
      await reader.close()
      for (const w of workers) await w.stop()
      await shared.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('workers use its store processes, and a change one commits reaches a watcher in the other', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-shared-store-'))
    const store = {
      main: { driver: 'sqlite', blob: 'fs', search: 'none' },
      sqlite: { dir: path.join(dir, 'accounts') },
      fs: { dir: path.join(dir, 'blobs') },
      processes: { count: 1, socket_dir: path.join(dir, 's') },
    }
    const shared = await startSharedStore(loader(store), dir, quiet)
    const workers: Awaited<ReturnType<typeof start>>[] = []
    try {
      const children = () => process.getActiveResourcesInfo().filter((r) => r === 'ProcessWrap').length
      const before = children()
      process.env.HARAKA_WORKER = '1'
      try {
        for (let i = 0; i < 2; i++) workers.push(await start({ services: ['store'], store }))
      } finally {
        delete process.env.HARAKA_WORKER
      }
      // the workers connect to the store process and the hub: they start none of their own
      assert.equal(children(), before)
      const [a, b] = workers.map((w) => w.server.services.get(storeServiceRef)) as [StoreService, StoreService]
      const alice = 'alice' as AccountId
      await a.ensureAccount(alice)
      const watching = await b.open(alice)
      const seen = new Promise<ChangeBeacon>((resolve) =>
        watching.watch({ type: 'personal' }, (beacon) => {
          if (beacon.mailbox !== null) resolve(beacon)
        }),
      )
      const writing = await a.open(alice)
      const inbox = (await writing.mailboxes()).find((m) => m.name === 'INBOX')
      const blob = writing.blobWriter()
      await blob.write(Buffer.from('Subject: shared\r\n\r\nbody\r\n'))
      await writing.append(
        inbox?.id as MailboxId,
        [{ blob: await blob.commit(), flags: [], internalDate: Date.now() }],
        { protocol: 'imap', session: null },
      )
      assert.equal((await seen).mailbox, inbox?.id)
      await writing.close()
      await watching.close()
    } finally {
      for (const w of workers) await w.stop()
      await shared.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('gives each store process its own blob-pack shard and keeps processes.count = 0 unsharded', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-shared-pack-'))
    const packDir = path.join(dir, 'pack')
    const store = {
      main: { driver: 'sqlite', blob: 'pack', search: 'none' },
      sqlite: { dir: path.join(dir, 'accounts') },
      pack: { dir: packDir },
      processes: { count: 2, socket_dir: path.join(dir, 's') },
    }
    const shared = await startSharedStore(loader(store), dir, quiet)
    const workers: Awaited<ReturnType<typeof start>>[] = []
    try {
      process.env.HARAKA_WORKER = '1'
      try {
        for (let i = 0; i < 2; i++) workers.push(await start({ services: ['store'], store }))
      } finally {
        delete process.env.HARAKA_WORKER
      }
      assert.equal(fs.existsSync(path.join(packDir, 'shard-0', 'index.sqlite')), true)
      assert.equal(fs.existsSync(path.join(packDir, 'shard-1', 'index.sqlite')), true)
      assert.equal(fs.existsSync(path.join(packDir, 'index.sqlite')), false)

      const [a, b] = workers.map((w) => w.server.services.get(storeServiceRef)) as [StoreService, StoreService]
      const alice = 'alice@example.com' as AccountId
      await a.ensureAccount(alice)
      const sa = await a.open(alice)
      const inbox = (await sa.mailboxes()).find((m) => m.name === 'INBOX')?.id as MailboxId
      const raw = 'Subject: sharded pack\r\n\r\nhello across workers\r\n'
      const w = sa.blobWriter()
      await w.write(Buffer.from(raw))
      const blob = await w.commit()
      await sa.append(inbox, [{ blob, flags: [], internalDate: Date.now() }], { protocol: 'imap', session: null })
      await sa.close()

      const sb = await b.open(alice)
      const chunks: Buffer[] = []
      for await (const c of await sb.openPart({ blob: blob.id, start: 0, end: blob.size })) chunks.push(Buffer.from(c))
      assert.equal(Buffer.concat(chunks).toString('utf8'), raw)
      await sb.close()

      // processes.count = 0 keeps the unsharded single-process layout
      const singleDir = path.join(dir, 'single')
      const single = await start({
        services: ['store'],
        store: {
          main: { driver: 'sqlite', blob: 'pack', search: 'none' },
          sqlite: { dir: path.join(singleDir, 'accounts') },
          pack: { dir: path.join(singleDir, 'pack') },
          processes: { count: 0 },
        },
      })
      try {
        assert.equal(fs.existsSync(path.join(singleDir, 'pack', 'index.sqlite')), true)
        assert.equal(fs.existsSync(path.join(singleDir, 'pack', 'shard-0')), false)
      } finally {
        await single.stop()
      }
    } finally {
      for (const w of workers) await w.stop()
      await shared.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
