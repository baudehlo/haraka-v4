import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServer, type Server } from 'haraka'
import { Client, recordSink } from '../../haraka/test/support.ts'
import { flatFileDirectory, flatFileSchema } from '../src/index.ts'

/** auth/flat_file through the real server: an unchanged auth_flat_file.ini, SMTP AUTH after STARTTLS. */
let root: string
let server: Server
let port: number
const fixtures = path.join(import.meta.dirname, '..', '..', '..', 'test', 'fixtures', 'tls')
const b64 = (s: string) => Buffer.from(s).toString('base64')

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-x-parity-auth-'))
  const cfg = path.join(root, 'config')
  fs.mkdirSync(cfg)
  const files: Record<string, string> = {
    me: 'mx.test\n',
    'http.ini': '[main]\nenabled=false\n',
    'tls.ini': `[main]\nkey=${path.join(fixtures, 'key.pem')}\ncert=${path.join(fixtures, 'cert.pem')}\n`,
    'smtp.ini': '[main]\nnodes=0\nhost_list=example.com\n[listener:mx]\nhost=127.0.0.1\nport=0\ntls=starttls\n',
    plugins: 'auth/flat_file\n',
    'auth_flat_file.ini':
      '[core]\nmethods=PLAIN,LOGIN,CRAM-MD5,DIGEST-MD5\n\n[users]\nalice@example.com=alice-pass\nbob=bob-pass\n',
  }
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(cfg, f), t)
  server = await createServer({ config: { dir: cfg, watch: false }, log: { sinks: [recordSink()] } })
  port = (await server.listen())[0]?.info.port ?? 0
})
after(async () => {
  await server.close()
  fs.rmSync(root, { recursive: true, force: true })
})

async function secured(): Promise<Client> {
  const c = await Client.connect(port)
  await c.read()
  await c.send('EHLO client.test')
  assert.match(await c.send('STARTTLS'), /^220 /)
  await c.starttls()
  await c.send('EHLO client.test')
  return c
}

describe('auth/flat_file', () => {
  it('offers the [core] methods (PLAIN and LOGIN after TLS only) and logs in the [users]', async () => {
    const plain = await Client.connect(port)
    await plain.read()
    assert.match(await plain.send('EHLO client.test'), /\n250[- ]AUTH CRAM-MD5$/m)
    plain.close()
    const c = await secured()
    assert.match(await c.send('EHLO client.test'), /\n250[- ]AUTH PLAIN LOGIN CRAM-MD5$/m)
    assert.equal(await c.send(`AUTH PLAIN ${b64('\0alice@example.com\0wrong')}`), '535 5.7.8 Authentication failed')
    assert.equal(
      await c.send(`AUTH PLAIN ${b64('\0alice@example.com\0alice-pass')}`),
      '235 2.7.0 Authentication successful',
    )
    c.close()
    const l = await secured()
    assert.match(await l.send('AUTH LOGIN'), /^334 /)
    assert.match(await l.send(b64('bob')), /^334 /)
    assert.equal(await l.send(b64('bob-pass')), '235 2.7.0 Authentication successful')
    l.close()
  })

  it('logs in with CRAM-MD5 from the plaintext password', async () => {
    const c = await Client.connect(port)
    await c.read()
    await c.send('EHLO client.test')
    const challenge = Buffer.from((await c.send('AUTH CRAM-MD5')).slice(4), 'base64')
    const digest = createHmac('md5', 'bob-pass').update(challenge).digest('hex')
    assert.equal(await c.send(b64(`bob ${digest}`)), '235 2.7.0 Authentication successful')
    c.close()
  })

  it('constrain_sender: MAIL FROM must share the login organizational domain', async () => {
    const c = await secured()
    await c.send(`AUTH PLAIN ${b64('\0alice@example.com\0alice-pass')}`)
    assert.equal(
      await c.send('MAIL FROM:<ceo@other.org>'),
      "550 5.7.1 Envelope domain 'other.org' doesn't match AUTH domain 'example.com'",
    )
    assert.match(await c.send('MAIL FROM:<alice@mail.example.com>'), /^250 /)
    c.close()
    const b = await secured()
    await b.send(`AUTH PLAIN ${b64('\0bob\0bob-pass')}`)
    assert.match(await b.send('MAIL FROM:<any@where.test>'), /^250 /)
    b.close()
  })
})

describe('auth_flat_file.ini', () => {
  it('reads methods, constrain_sender (default true) and users', () => {
    const v = (x: unknown) =>
      (flatFileSchema['~standard'].validate(x) as unknown as { value: { methods: string[]; constrainSender: boolean } })
        .value
    assert.deepEqual(v(undefined), { methods: [], constrainSender: true, users: new Map() })
    assert.equal(v({ core: { constrain_sender: 'false', methods: 'plain, login' } }).constrainSender, false)
    assert.deepEqual(v({ core: { methods: 'plain, login' } }).methods, ['PLAIN', 'LOGIN'])
  })

  it('the directory knows logins only', async () => {
    const d = flatFileDirectory(() => new Map([['u', 'p']]))
    assert.equal((await d.principal('flat_file:u' as never))?.name, 'u')
    assert.equal(await d.principal('flat_file:x' as never), null)
    assert.deepEqual(await d.resolveAddress('u@x'), { type: 'unknown' })
    assert.equal(await d.domain('x'), null)
    assert.equal((await d.verifyPassword('flat_file:x' as never, '')).ok, false)
    assert.equal(typeof (await d.cramMd5?.('flat_file:x' as never)), 'string')
  })
})
