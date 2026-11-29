import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { directoryServiceRef } from '@haraka/auth'
import type { AccountId } from '@haraka/core'
import { storeServiceRef } from '@haraka/store'
import { memoryDirectory } from '../../deliver/test/support/directory.ts'
import { memoryQueue } from '../../deliver/test/support/memory-queue.ts'
import { Client, type Started, start } from './support.ts'

describe('inbound to the mailbox: smtp → queue (local) → deliver → store', () => {
  let s: Started
  const queue = memoryQueue()
  const directory = memoryDirectory({
    principals: [{ name: 'alice', emails: ['alice@local.test'] }],
    aliases: { 'team@local.test': ['alice@local.test', 'far@remote.test'] },
    domains: [{ name: 'local.test' }],
  })
  before(async () => {
    s = await start(
      {
        services: ['store', 'smtp', 'deliver'],
        store: { main: { driver: 'memory', blob: 'memory' } },
        deliver: { 'listener:lmtp': { host: '127.0.0.1', port: 0, protocol: 'lmtp' } },
      },
      { queue, services: [{ ref: directoryServiceRef, impl: directory }] },
    )
  })
  after(() => s.stop())

  it('delivers to INBOX, forwards the remote alias target, LMTP-in delivers straight to the store', async () => {
    const c = await Client.connect(s.port)
    await c.read()
    await c.send('EHLO c.test')
    await c.send('MAIL FROM:<a@b.test>')
    assert.equal(await c.send('RCPT TO:<alice@local.test>'), '250 2.1.5 <alice@local.test> OK')
    assert.equal(await c.send('RCPT TO:<team@local.test>'), '250 2.1.5 <team@local.test> OK')
    assert.equal(await c.send('RCPT TO:<nobody@local.test>'), '550 5.1.1 <nobody@local.test> No such user here')
    await c.send('DATA')
    c.write('Subject: hello alice\r\n\r\nbody\r\n.\r\n')
    assert.match(await c.read(), /^250 /)
    c.close()
    const account = () => s.server.services.get(storeServiceRef).open('alice' as AccountId)
    let count = 0
    for (let i = 0; i < 100 && count === 0; i++) {
      await new Promise((r) => setTimeout(r, 20))
      const acc = await account().catch(() => null)
      if (acc === null) continue
      const inbox = (await acc.mailboxes()).find((m) => m.name === 'INBOX')
      count = inbox ? (await acc.status(inbox.id)).messages : 0
    }
    assert.equal(count, 1)
    const remote = [...(await queue.list({ class: 'remote' }, { limit: 10 })).items]
    assert.deepEqual(
      remote.map((i) => i.rcpts.map((r) => r.address.address)),
      [['far@remote.test']],
    )
    const lmtp = await Client.connect(s.server.listeners.find((l) => l.name === 'lmtp')?.port as number)
    await lmtp.read()
    await lmtp.send('LHLO c.test')
    await lmtp.send('MAIL FROM:<a@b.test>')
    await lmtp.send('RCPT TO:<alice@local.test>')
    await lmtp.send('DATA')
    lmtp.write('Subject: via lmtp\r\n\r\nb\r\n.\r\n')
    assert.match(await lmtp.read(), /^250 /)
    lmtp.close()
  })
})
