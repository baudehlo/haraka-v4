import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { type ReferenceScannerOptions, startReferenceScanner } from '../../../conformance/external/reference-scanner.ts'
import { Client, memoryQueue, start } from '../../haraka/test/support.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-milter-hooks-'))
const cleanup: (() => unknown)[] = []
after(async () => {
  for (const c of cleanup.reverse()) await c()
  fs.rmSync(dir, { recursive: true, force: true })
})

const GTUBE = `XJS*C4JDBQADN1.NSBN3*2IDNEN*GTUBE-${'STANDARD-ANTI-UBE-TEST-EMAIL'}*C.34X`

async function scanner(options: ReferenceScannerOptions = {}) {
  const s = await startReferenceScanner(options)
  cleanup.push(s.close)
  return s
}

async function server(sections: Record<string, Record<string, unknown>>) {
  const queue = memoryQueue()
  const s = await start({ plugins: ['mtahooks'], external: sections }, { queue })
  cleanup.push(s.stop)
  return { ...s, queue }
}

const ask = (c: Client, line: string): Promise<string> => Promise.race([c.send(line), c.closed.then(() => 'closed')])
const MSG = (body = 'hello') => `From: <a@x.test>\r\nTo: <b@example.com>\r\nSubject: hi\r\n\r\n${body}\r\n`

async function send(port: number, opts: { rcpts?: string[]; body?: string } = {}) {
  const c = await Client.connect(port)
  const r: Record<string, string> = { greeting: await c.read() }
  r.ehlo = await ask(c, 'EHLO client.test')
  r.mail = await ask(c, 'MAIL FROM:<a@x.test> BODY=8BITMIME')
  const out: string[] = []
  for (const to of opts.rcpts ?? ['b@example.com']) out.push(await ask(c, `RCPT TO:<${to}>`))
  r.rcpt = out.join('|')
  r.data = await ask(c, 'DATA')
  if (r.data.startsWith('354')) r.dot = await ask(c, `${MSG(opts.body)}.`)
  r.quit = await ask(c, 'QUIT')
  c.close()
  return r
}

const section = (s: { registrationUrl: string; token: string }, extra: Record<string, unknown> = {}) => ({
  registration: s.registrationUrl,
  token: s.token,
  stages: 'rcpt,data',
  properties: '/session,/envelope,/message,/rawMessage',
  grant: ['/action', '/response', '/message/headers', '/ext/org.example.reference max=1024'],
  timeout_ms: 1000,
  ...extra,
})

describe('MTA Hooks client against the reference scanner', () => {
  it('registers, sends the data stage, applies the patch and queues', async () => {
    const sc = await scanner()
    const s = await server({ 'mtahooks.spam': section(sc) })
    const r = await send(s.port)
    assert.match(r.dot as string, /^250/, JSON.stringify(r))
    const reg = [...sc.registrations.values()][0]
    assert.ok(reg)
    const data = sc.hooks.find((h) => h.request.stage === 'data')
    assert.equal(data?.registration, reg.id)
    assert.equal(data?.context.length ? true : false, true)
    assert.equal(data?.request.action, 'accept')
    assert.equal(data?.request.decidedBy, 'mta')
    assert.deepEqual(data?.request.envelope?.from, { address: 'a@x.test', parameters: { BODY: '8BITMIME' } })
    assert.equal(data?.request.envelope?.to[0]?.status, 'accepted')
    assert.match(Buffer.from(String(data?.request.rawMessage), 'base64').toString(), /Subject: hi/)
    assert.equal(data?.request.senderAuth, undefined)
    const [q] = [...s.queue.items.values()]
    assert.match(q?.body.toString() ?? '', /^X-Reference-Scanner: clean\r\n/)
  })

  it('rejects at rcpt and data', async () => {
    const sc = await scanner()
    const s = await server({ 'mtahooks.spam': section(sc) })
    const r = await send(s.port, { rcpts: ['blocked@example.com', 'b@example.com'], body: GTUBE })
    assert.match(r.rcpt as string, /^550 5\.1\.1 Blocked recipient\|250/)
    assert.match(r.dot as string, /^550 5\.7\.1 Spam detected/)
    assert.equal(s.queue.items.size, 0)
  })
})
