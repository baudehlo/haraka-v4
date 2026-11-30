import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { type DirectoryBackend, directoryServiceRef } from '@haraka/auth'
import type { AccountId, PrincipalId } from '@haraka/core'
import { groupwareServiceRef, type ParsedCalendar } from '@haraka/groupware'
import { memoryDirectory } from '../../deliver/test/support/directory.ts'
import { memoryQueue } from '../../deliver/test/support/memory-queue.ts'
import { Client, type Started, start } from './support.ts'

const memory = memoryDirectory({
  principals: [
    { name: 'alice', emails: ['alice@local.test'] },
    { name: 'bob', emails: ['bob@local.test'] },
  ],
  domains: [{ name: 'local.test' }],
})
const directory: DirectoryBackend = {
  ...memory,
  principalByAccount: async (account) => memory.principal(account as string as PrincipalId),
  verifyPassword: async (_id, password) =>
    ({ ok: password === 'secret' }) as Awaited<ReturnType<DirectoryBackend['verifyPassword']>>,
}

const EVENT = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//e2e//EN',
  'BEGIN:VEVENT',
  'UID:e2e-meeting',
  'DTSTAMP:20260101T000000Z',
  'DTSTART:20260302T090000Z',
  'DTEND:20260302T100000Z',
  'SUMMARY:Quarterly review',
  'ORGANIZER:mailto:alice@local.test',
  'ATTENDEE;PARTSTAT=ACCEPTED:mailto:alice@local.test',
  'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:bob@local.test',
  'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:carol@remote.test',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n')

const REPLY = [
  'From: Carol <carol@remote.test>',
  'To: alice@local.test',
  'Subject: Accepted: Quarterly review',
  'MIME-Version: 1.0',
  'Content-Type: text/calendar; charset=utf-8; method=REPLY',
  '',
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//remote//EN',
  'METHOD:REPLY',
  'BEGIN:VEVENT',
  'UID:e2e-meeting',
  'DTSTAMP:20260101T010000Z',
  'DTSTART:20260302T090000Z',
  'SEQUENCE:0',
  'ORGANIZER:mailto:alice@local.test',
  'ATTENDEE;PARTSTAT=ACCEPTED:mailto:carol@remote.test',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n')

async function eventuallyText(get: () => Promise<string | null>, re: RegExp): Promise<string> {
  let last: string | null = null
  for (let i = 0; i < 200; i++) {
    last = await get()
    if (last !== null && re.test(last)) return last
    await new Promise((r) => setTimeout(r, 20))
  }
  return last ?? ''
}

describe('scheduling end to end: CalDAV invitation, local delivery, iMIP out and an iMIP REPLY through SMTP', () => {
  let s: Started
  const queue = memoryQueue()
  before(async () => {
    s = await start(
      {
        services: ['store', 'smtp', 'deliver', '@haraka/dav'],
        store: { main: { driver: 'memory', blob: 'memory', search: 'none' } },
        dav: { main: { allow_insecure: true }, scheduling: { require_aligned: false } },
        plugins: 'imip',
      },
      { queue, services: [{ ref: directoryServiceRef, impl: directory }] },
    )
  })
  after(() => s?.stop())

  const copy = async (account: string) => {
    const store = await s.server.services.get(groupwareServiceRef).open(account as AccountId)
    for await (const page of store.query(
      { kind: 'calendar', collections: null, uid: 'e2e-meeting' },
      { data: true, parsed: true },
    ))
      for (const o of page)
        return (
          new TextDecoder().decode(o.data).replace(/\r\n[ \t]/g, '') +
          JSON.stringify((o.parsed as ParsedCalendar).index.attendees)
        )
    return null
  }

  it("invites bob locally, carol by mail, and applies carol's reply to alice's event", async () => {
    const put = await fetch(`http://127.0.0.1:${s.http}/dav/calendars/alice/default/review.ics`, {
      method: 'PUT',
      headers: {
        authorization: `Basic ${Buffer.from('alice@local.test:secret').toString('base64')}`,
        'content-type': 'text/calendar',
      },
      body: EVENT,
    })
    assert.equal(put.status, 201)
    assert.match((await copy('bob')) ?? '', /SUMMARY:Quarterly review/)
    const remote = (await queue.list({ class: 'remote' }, { limit: 10 })).items
    assert.equal(remote.length, 1)
    assert.equal(remote[0]?.rcpts[0]?.address.address, 'carol@remote.test')
    const chunks: Uint8Array[] = []
    for await (const c of await queue.body(remote[0]?.id as never)) chunks.push(c)
    assert.match(Buffer.concat(chunks).toString(), /method=REQUEST/)

    const c = await Client.connect(s.port)
    await c.read()
    await c.send('EHLO remote.test')
    await c.send('MAIL FROM:<carol@remote.test>')
    assert.match(await c.send('RCPT TO:<alice@local.test>'), /^250 /)
    await c.send('DATA')
    c.write(`${REPLY.replace(/\r\n\./g, '\r\n..')}\r\n.\r\n`)
    assert.match(await c.read(), /^250 /)
    c.close()
    const applied = await eventuallyText(() => copy('alice'), /PARTSTAT=ACCEPTED[^\r\n]*mailto:carol@remote\.test/)
    assert.match(applied, /PARTSTAT=ACCEPTED[^\r\n]*mailto:carol@remote\.test/)
  })
})
