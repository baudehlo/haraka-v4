import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { directoryServiceRef } from '@haraka/auth'
import { type AccountId, dnsServiceRef } from '@haraka/core'
import { type QueueItem, queueStoreRef } from '@haraka/queue'
import { srsReverse } from '@haraka/sieve'
import { storeServiceRef } from '@haraka/store'
import { createServer, type Server } from 'haraka'
import { zoneResolver } from '../../../conformance/outbound/fake-dns.ts'
import { Client as SmtpClient } from '../../haraka/test/support.ts'
import { Client, plain } from './support.ts'

const SUITE = path.join(import.meta.dirname, '..', '..', '..', 'examples', 'suite', 'config')

/**
 * examples/suite as shipped, in a temp copy: every listener on port 0, the data directories in the temp dir, and
 * `outbound` left out so the responses and redirects stay in the queue to be inspected. DNS is a fake zone.
 */
function suiteCopy(root: string): string {
  const dir = path.join(root, 'config')
  fs.cpSync(SUITE, dir, { recursive: true })
  for (const file of fs.readdirSync(dir)) {
    const p = path.join(dir, file)
    let text = fs.readFileSync(p, 'utf8')
    text = text
      .replace(/^port=\d+$/gm, 'port=0')
      .replace(/^(imap|imaps|pop3|pop3s)=127\.0\.0\.1:\d+$/gm, '$1=127.0.0.1:0')
      .replaceAll('../../.work/suite', path.join(root, 'work'))
    if (file === 'services') text = text.replace(/^outbound$/m, '')
    fs.writeFileSync(p, text)
  }
  return dir
}

const SCRIPT = `require ["fileinto", "mailbox", "vacation", "copy"];
if header :contains "subject" "[list]" { fileinto :create "Lists"; stop; }
if header :contains "subject" "forward me" { redirect :copy "carol@remote.example"; }
vacation :days 1 :subject "Away" "I am away until Monday.";
`

describe('examples/suite: a script uploaded over ManageSieve runs at delivery', () => {
  let root: string
  let server: Server
  let account: AccountId
  const port = (name: string) => server.listeners.find((l) => l.name === name)?.port as number

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-v4-sieve-suite-'))
    server = await createServer({
      config: { dir: suiteCopy(root), watch: false },
      services: [{ ref: dnsServiceRef, impl: zoneResolver({}) }],
      log: { sinks: [{ format: 'json', write: () => undefined }] },
    })
    await server.listen()
    const alice = await server.services.get(directoryServiceRef).lookup('alice@suite.test')
    account = alice?.account as AccountId
  })
  after(async () => {
    await server?.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  async function send(subject: string, from = 'sender@remote.example') {
    const c = await SmtpClient.connect(port('mx'))
    await c.read()
    await c.send('EHLO client.remote.example')
    await c.send(`MAIL FROM:<${from}>`)
    assert.match(await c.send('RCPT TO:<alice@suite.test>'), /^250 /)
    await c.send('DATA')
    c.write(
      `From: <${from}>\r\nTo: alice@suite.test\r\nSubject: ${subject}\r\nMessage-ID: <${subject.replace(/\W/g, '')}@remote.example>\r\n\r\nHello.\r\n.\r\n`,
    )
    assert.match(await c.read(), /^250 /)
    await c.send('QUIT')
    c.close()
  }

  async function counts(): Promise<Record<string, number>> {
    const s = await server.services.get(storeServiceRef).open(account)
    try {
      const out: Record<string, number> = {}
      for (const mb of await s.mailboxes()) {
        const n = (await s.status(mb.id)).messages
        if (n) out[mb.name] = n
      }
      return out
    } finally {
      await s.close()
    }
  }

  async function until<T>(get: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
    let v = await get()
    for (let i = 0; i < 250 && !ok(v); i++) {
      await new Promise((r) => setTimeout(r, 20))
      v = await get()
    }
    return v
  }

  const remote = async (): Promise<readonly QueueItem[]> =>
    (await server.services.get(queueStoreRef).list({ class: 'remote' }, { limit: 50 })).items

  it('uploads and activates the script over ManageSieve with SASL PLAIN', async () => {
    const c = await Client.connect(port('managesieve'))
    assert.match(c.data, /"SIEVE" "[^"]*vacation[^"]*"/)
    assert.match(await c.command(`AUTHENTICATE "PLAIN" "${plain('alice@suite.test', 'alice-dev-password')}"`), /^OK/)
    const bytes = Buffer.byteLength(SCRIPT)
    assert.equal(await c.command(`PUTSCRIPT "main" {${bytes}+}\r\n${SCRIPT}`), 'OK\r\n')
    assert.equal(await c.command('SETACTIVE "main"'), 'OK\r\n')
    assert.equal(await c.command('LISTSCRIPTS'), '"main" ACTIVE\r\nOK\r\n')
    await c.command('LOGOUT')
  })

  it('files list mail into a created folder', async () => {
    await send('[list] weekly news')
    assert.deepEqual(await until(counts, (c) => c.Lists === 1), { Lists: 1 })
    assert.equal((await remote()).length, 0, 'stop skipped the vacation')
  })

  it('keeps other mail and replies once per sender', async () => {
    await send('hello')
    await until(counts, (c) => c.INBOX === 1)
    const first = await until(remote, (q) => q.length === 1)
    assert.equal(first.length, 1)
    const reply = first[0] as QueueItem
    assert.equal(reply.mailFrom.address, '')
    assert.deepEqual(
      reply.rcpts.map((r) => [r.address.address, r.params.NOTIFY]),
      [['sender@remote.example', 'NEVER']],
    )
    const text = await new Response(await server.services.get(queueStoreRef).body(reply.id)).text()
    assert.match(text, /^From: alice@suite\.test\r\nTo: <sender@remote\.example>\r\nSubject: Away\r\n/)
    assert.match(text, /Auto-Submitted: auto-replied \(vacation\)/)
    await send('hello again')
    await until(counts, (c) => c.INBOX === 2)
    assert.equal((await remote()).length, 1, 'the second message got no response')
  })

  it('redirects with an SRS envelope sender and keeps a copy', async () => {
    await send('please forward me')
    await until(counts, (c) => c.INBOX === 3)
    const items = await until(remote, (q) => q.length === 2)
    const redirect = items.find((i) => i.rcpts[0]?.address.address === 'carol@remote.example')
    assert.ok(redirect, 'the redirect is queued')
    assert.match(redirect.mailFrom.address, /^SRS0=.{4}=..=remote\.example=sender@mail\.suite\.test$/)
    assert.equal(
      srsReverse(redirect.mailFrom.address, { secret: 'suite-dev-srs-secret', domain: 'mail.suite.test' }),
      'sender@remote.example',
    )
    const text = await new Response(await server.services.get(queueStoreRef).body(redirect.id)).text()
    assert.match(text, /^X-Haraka-Sieve-Redirect: /)
  })
})
