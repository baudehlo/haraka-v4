import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { RawImap } from '../../../conformance/clients/imap-raw.ts'
import { lmtpSend } from '../../../conformance/clients/lmtp.ts'
import { main } from '../../../conformance/imap/server.ts'
import { freePort } from './support/fixtures.ts'

describe('conformance IMAP + LMTP server', () => {
  for (const store of ['memory', 'sqlite']) {
    it(`delivers over LMTP and serves the message over IMAP (${store})`, async () => {
      const imapPort = freePort()
      const lmtpPort = freePort()
      const close = await main([
        '--port',
        String(imapPort),
        '--lmtp-port',
        String(lmtpPort),
        '--store',
        store,
        '--users',
        'alice:a',
      ])
      try {
        const replies = await lmtpSend(lmtpPort, ['alice@example.org'], 'Subject: hi\r\n\r\n.dot\r\n')
        assert.match(replies[0] as string, /^250 2\.0\.0 alice delivered uid=1$/)
        const c = new RawImap(imapPort)
        await c.greeting
        await c.run('LOGIN alice a')
        await c.run('SELECT INBOX')
        const f = await c.run('FETCH 1 BODY.PEEK[TEXT]')
        assert.match(f[0] as string, /\{6\}\r\n\.dot\r\n/)
        assert.match(
          (await lmtpSend(lmtpPort, ['nobody@example.org'], 'x').catch((e: Error) => [e.message]))[0] as string,
          /550|no recipients|503/,
        )
        c.close()
      } finally {
        await close()
      }
    })
  }
})
