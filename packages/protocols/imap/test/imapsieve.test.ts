import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { RawImap } from '../../../../conformance/clients/imap-raw.ts'
import type { ImapSieveEvent, ImapSieveRunner } from '../src/index.ts'
import { startImap, type TestServer } from './support/fixtures.ts'

describe('IMAP session imapsieve triggers (RFC 6785)', () => {
  let server: TestServer | null = null
  after(async () => {
    await server?.close()
  })

  it('invokes imapSieve on APPEND, COPY, MOVE, REPLACE and STORE, and isolates runner errors', async () => {
    const events: ImapSieveEvent[] = []
    let failNext = false
    const runner: ImapSieveRunner = {
      async handle(ev) {
        if (failNext) {
          failNext = false
          throw new Error('sieve crashed')
        }
        events.push(ev)
      },
    }
    server = await startImap({ imapSieve: () => runner, users: { 'alice@example.com': 'pw' } })
    const c = new RawImap(server.port)
    try {
      await c.greeting
      assert.match((await c.run('LOGIN alice@example.com pw')).at(-1) as string, /OK/)
      assert.match((await c.run('CREATE Target')).at(-1) as string, /OK/)

      const body = 'From: a@b\r\nSubject: Hi\r\n\r\nHello\r\n'
      assert.match((await c.run('APPEND INBOX', body)).at(-1) as string, /OK/)
      assert.equal(events.length, 1)
      assert.equal(events[0]?.cause, 'APPEND')
      assert.equal(events[0]?.mailbox.name, 'INBOX')
      assert.equal(events[0]?.user, 'alice@example.com')
      assert.equal(events[0]?.email, 'alice@example.com')
      assert.equal(events[0]?.uids.length, 1)

      assert.match((await c.run('SELECT INBOX')).at(-1) as string, /OK/)
      assert.match((await c.run('STORE 1 +FLAGS (\\Flagged)')).at(-1) as string, /OK/)
      assert.equal(events.length, 2)
      assert.equal(events[1]?.cause, 'FLAG')
      assert.deepEqual(events[1]?.changedFlags, ['\\Flagged'])

      assert.match((await c.run('COPY 1 Target')).at(-1) as string, /OK/)
      assert.equal(events.length, 3)
      assert.equal(events[2]?.cause, 'COPY')
      assert.equal(events[2]?.mailbox.name, 'Target')

      const body2 = 'From: a@b\r\nSubject: Hi2\r\n\r\nWorld\r\n'
      assert.match((await c.run('REPLACE 1 INBOX', body2)).at(-1) as string, /OK/)
      assert.equal(events.length, 4)
      assert.equal(events[3]?.cause, 'APPEND')
      assert.equal(events[3]?.mailbox.name, 'INBOX')

      assert.match((await c.run('MOVE 1 Target')).at(-1) as string, /OK/)
      assert.equal(events.length, 5)
      assert.equal(events[4]?.cause, 'COPY')
      assert.equal(events[4]?.mailbox.name, 'Target')

      // Runner errors are logged and never fail the IMAP command
      failNext = true
      assert.match((await c.run('APPEND INBOX', body)).at(-1) as string, /OK/)
      assert.match((await c.run('LOGOUT')).at(-1) as string, /OK/)
    } finally {
      c.close()
    }
  })
})
