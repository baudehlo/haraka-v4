import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { createConfigLoader } from '@haraka/config'
import { type AccountId, createLogger, type MailboxId } from '@haraka/core'
import { type ChangeBeacon, type StoreService, storeServiceRef } from '@haraka/store'
import { startSharedStore, unixSocketPathMax } from '../src/store-service.ts'
import { start } from './support.ts'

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
    await assert.rejects(startSharedStore(loader({ main: { driver: 'memory' } }), os.tmpdir()), /driver = memory/)
    await assert.rejects(
      startSharedStore(loader({ main: { driver: 'sqlite' }, processes: { count: 0 } }), os.tmpdir()),
      /count = 0/,
    )
  })

  it('workers use its store processes, and a change one commits reaches a watcher in the other', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-shared-store-'))
    const store = {
      main: { driver: 'sqlite', blob: 'fs', search: 'none' },
      sqlite: { dir: path.join(dir, 'accounts') },
      fs: { dir: path.join(dir, 'blobs') },
      processes: { count: 1, socket_dir: path.join(dir, 's') },
    }
    const shared = await startSharedStore(loader(store), dir)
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
})
