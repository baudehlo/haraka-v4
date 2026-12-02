import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AccountId, HookKernel, ServiceRef, Services } from '@haraka/core'
import { saslServiceRef } from '@haraka/auth'
import { createConfigLoader, schema } from '@haraka/config'
import { messageIndexer } from '@haraka/message-index'
import {
  createInProcessNotifier,
  createMemoryBlobStore,
  createMemoryDriver,
  createStoreService,
  StoreError,
  storeServiceRef,
} from '@haraka/store'
import type { HarakaHooks } from 'haraka'
import { RawImap } from '../../../../conformance/clients/imap-raw.ts'
import { textLogger } from '../../../../conformance/smtp/log.ts'
import { createImapService, imapConfigShape, listenSpec, service, settingsFromConfig } from '../src/index.ts'
import { storeFailure } from '../src/session/errors.ts'
import { fixtureSasl, memoryStore, startImap } from './support/fixtures.ts'

const last = (lines: string[]) => lines.at(-1) as string
const services = (entries: [ServiceRef<unknown>, unknown][]): Services => {
  const map = new Map(entries.map(([ref, impl]) => [ref.id, impl]))
  return { get: <T>(ref: ServiceRef<T>) => map.get(ref.id) as T, find: <T>(ref: ServiceRef<T>) => map.get(ref.id) as T }
}

describe('imap service factory', () => {
  it('reads imap.ini and mounts imap (STARTTLS) and imaps', async () => {
    const log = textLogger(() => {}, { scope: 'boot' })
    const config = createConfigLoader(
      {
        kind: 'objects',
        objects: { imap: { main: { greeting: 'hi there' }, extensions: { sort: false } } },
        env: false,
      },
      log,
    )
    assert.equal(service, createImapService)
    const svc = await createImapService({
      config,
      log,
      me: 'mx.example',
      root: null,
      services: services([
        [storeServiceRef, memoryStore()],
        [saslServiceRef, fixtureSasl({ alice: 'pw' })],
      ]),
      // the service registers no hooks
      kernel: {} as HookKernel<HarakaHooks>,
      signal: new AbortController().signal,
    })
    assert.equal(svc.name, 'imap')
    assert.deepEqual(
      svc.tcp?.map((m) => [m.listener, m.listen?.port, m.listen?.tls]),
      [
        ['imap', 143, 'starttls'],
        ['imaps', 993, 'implicit'],
      ],
    )
    assert.deepEqual(listenSpec('10.0.0.1:1143', 'none', 5), {
      host: '10.0.0.1',
      port: 1143,
      protocol: 'imap',
      tls: 'none',
      idleMs: 1_800_000,
    })
    assert.equal(listenSpec('143', 'none', 0).host, '::')
    assert.deepEqual(svc.health?.(), [{ name: 'imap', ok: true, detail: '0 sessions' }])
    await config.close()
  })

  it('maps every imap.ini value to session settings', () => {
    const r = schema(imapConfigShape)['~standard'].validate({})
    assert.ok('value' in r)
    const s = settingsFromConfig((r as { value: never }).value, true, 'mx.example')
    assert.equal(s.starttls, true)
    assert.equal(s.hostname, 'mx.example')
    assert.equal(s.compress, true)
    assert.equal(s.appendLimit, 50 * 1024 * 1024)
    assert.equal(s.jmapUrl, null)
    assert.equal(s.sieveUrl, null)
    assert.deepEqual(s.disabled, [])
    const off = schema(imapConfigShape)['~standard'].validate({
      extensions: { catenate: 'false', uidbatches: 'false' },
    })
    assert.deepEqual(settingsFromConfig((off as { value: never }).value, false, 'x').disabled, [
      'CATENATE',
      'UIDBATCHES',
    ])
  })
})

describe('imap session: edges', () => {
  it('maps only store errors', () => {
    assert.equal(storeFailure(new Error('x')), null)
    assert.deepEqual(storeFailure(new StoreError('STORE_UIDVALIDITY', 'u')), { text: 'u' })
  })

  it('reads settings per connection and refuses oversized lines and literals', async (t) => {
    let greeting = 'first'
    const server = await startImap({ settings: () => ({ loginRequiresTls: false, greeting, appendLimit: 10 }) })
    t.after(() => server.close())
    const a = new RawImap(server.port)
    t.after(() => a.close())
    assert.match(await a.greeting, /\] first$/)
    greeting = 'second'
    const b = new RawImap(server.port)
    assert.match(await b.greeting, /\] second$/)
    await b.run('LOGIN alice pw')
    assert.match(last(await b.run('APPEND INBOX', 'x'.repeat(20))), /NO \[TOOBIG\]/)
    b.socket.write(`L1 NOOP ${'x'.repeat(70_000)}\r\n`)
    assert.match((await b.waitLine(2000)) as string, /^L1 BAD Command refused: line-too-long/)
    b.socket.write(`* ${'x'.repeat(70_000)}\r\n`)
    assert.match((await b.waitLine(2000)) as string, /^\* BAD Command refused: line-too-long/)
    b.socket.write('L2 LOGIN {99999999999}\r\n')
    assert.match((await b.waitLine(2000)) as string, /^L2 NO \[TOOBIG\]|^L2 BAD/)
    b.close()
  })

  it('resynchronises a view from the UID list once the change log is trimmed', async () => {
    const driver = createMemoryDriver()
    const store = createStoreService({
      driver,
      blobs: createMemoryBlobStore(),
      notifier: createInProcessNotifier(),
      indexer: messageIndexer,
    })
    const server = await startImap({ store })
    const a = new RawImap(server.port)
    await a.greeting
    await a.run('LOGIN alice pw')
    for (let i = 1; i <= 3; i++) await a.run('APPEND INBOX', `Subject: ${i}\r\n\r\nx\r\n`)
    await a.run('SELECT INBOX')
    const b = new RawImap(server.port)
    await b.greeting
    await b.run('LOGIN alice pw')
    await b.run('SELECT INBOX')
    await b.run('STORE 1 +FLAGS.SILENT (\\Deleted)')
    await b.run('EXPUNGE')
    await b.run('APPEND INBOX', 'Subject: 4\r\n\r\nx\r\n')
    const d = await driver.open('alice' as AccountId)
    await d.trimTombstones(await d.highestModseq())
    await d.close()
    const n = await a.run('NOOP')
    assert.ok(n.includes('* 1 EXPUNGE'), n.join('\n'))
    assert.ok(n.includes('* 3 EXISTS'), n.join('\n'))
    a.close()
    b.close()
    await server.close()
  })

  it('counts its sessions and logs every line with the session id', async (t) => {
    const server = await startImap({ now: () => Date.UTC(2026, 0, 1), parser: { maxNesting: 4 }, preAuthMs: 60_000 })
    t.after(() => server.close())
    const c = new RawImap(server.port)
    await c.greeting
    await c.run('LOGIN alice pw')
    assert.equal([...server.handler.sessions][0]?.state, 'authenticated')
    await c.run('APPEND INBOX', 'Subject: d\r\n\r\nx\r\n')
    await c.run('SELECT INBOX')
    assert.match((await c.run('FETCH 1 INTERNALDATE'))[0] as string, /" 1-Jan-2026 00:00:00 \+0000"/)
    assert.match((await c.run('SEARCH ((((ALL)))))'))[0] as string, /BAD|SEARCH/)
    await c.run('LOGOUT')
    await c.closed
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(server.handler.sessions.size, 0)
    const ids = server.lines.filter((l) => !l.includes('[boot]'))
    assert.ok(ids.length > 0)
    for (const l of ids) assert.match(l, /^\[\w+\] \[[0-9A-F-]{36}\]/)
    await server.close()
  })
})
