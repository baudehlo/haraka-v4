import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createConfigLoader } from '@haraka/config'
import { createLogger } from '@haraka/core'
import {
  autodiscoverXml,
  type ClientSettings,
  escapeXml,
  loadClientSettings,
  mobileconfig,
  mozillaConfig,
  nameUuid,
  parseAddress,
  parsePoxRequest,
} from '../src/index.ts'

const pop3Only: ClientSettings = {
  host: 'mx.example.org',
  name: 'Ex & Co',
  imap: null,
  pop3: { host: 'pop.example.org', port: 110, tls: 'starttls' },
  submission: [{ host: 'mx.example.org', port: 587, tls: 'starttls' }],
  jmap: null,
  mtaSts: { mode: 'testing', maxAge: 86_400, mx: ['mx.example.org'] },
}

test('XML escaping covers every special character', () => {
  assert.equal(escapeXml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;')
})

test('POP3-only STARTTLS settings in each format', () => {
  const moz = mozillaConfig(pop3Only, 'example.org')
  assert.match(moz, /<displayName>Ex &amp; Co<\/displayName>/)
  assert.match(moz, /<incomingServer type="pop3">[\s\S]*<socketType>STARTTLS/)
  assert.doesNotMatch(moz, /type="imap"/)
  const pox = autodiscoverXml(pop3Only, 'a@example.org')
  assert.match(pox, /<Type>POP3<\/Type>[\s\S]*<Encryption>TLS<\/Encryption>/)
  assert.doesNotMatch(pox, /<Type>IMAP/)
  const profile = mobileconfig(pop3Only, 'a@example.org') as string
  assert.match(profile, /<string>EmailTypePOP<\/string>/)
  assert.match(profile, /<string>Ex &amp; Co<\/string>/)
  assert.equal(
    autodiscoverXml({ ...pop3Only, pop3: null, submission: [] }, 'a@example.org').includes('<Protocol>'),
    false,
  )
  assert.equal(mobileconfig({ ...pop3Only, submission: [] }, 'a@example.org'), null)
})

test('stable name UUIDs are RFC 4122-shaped', () => {
  const u = nameUuid('a@example.org')
  assert.match(u, /^[0-9A-F]{8}-[0-9A-F]{4}-8[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/)
  assert.equal(nameUuid('a@example.org'), u)
  assert.notEqual(nameUuid('b@example.org'), u)
})

test('address parsing', () => {
  assert.deepEqual(parseAddress(' Alice@Example.ORG '), { local: 'Alice', domain: 'example.org' })
  assert.equal(parseAddress(null), null)
  assert.equal(parseAddress(`${'a'.repeat(250)}@x.org`), null)
  assert.equal(parseAddress('a@localhost'), null)
  assert.equal(parseAddress('a"b@example.org'), null)
})

test('POX requests with prefixed tags; missing fields are null', () => {
  assert.deepEqual(parsePoxRequest('<a:Request><a:EMailAddress> x@y.org </a:EMailAddress></a:Request>'), {
    email: 'x@y.org',
    schema: null,
  })
})

test('autoconfig.ini hot-reloads into the settings', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'autoconfig-ini-'))
  await fs.writeFile(path.join(dir, 'autoconfig.ini'), '[main]\nhost=one.example.org\n')
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const log = createLogger({ sinks: [] }, { scope: 'config' })
  const config = createConfigLoader({ kind: 'directory', dir, watch: false }, log)
  const settings = await loadClientSettings({ config, me: 'me.example.org' })
  assert.equal(settings().host, 'one.example.org')
  await fs.writeFile(path.join(dir, 'autoconfig.ini'), '[main]\nhost=two.example.org\n[submission]\nport=587\n')
  await config.reload('autoconfig.ini')
  assert.equal(settings().host, 'two.example.org')
  assert.deepEqual(settings().submission, [{ host: 'two.example.org', port: 587, tls: 'implicit' }])
  const profile = mobileconfig({ ...settings(), name: '' }, 'a@example.org') as string
  assert.match(profile, /<string>EmailTypeIMAP<\/string>/)
  assert.match(profile, /<key>PayloadDisplayName<\/key>\s*<string>example\.org<\/string>/)
})
