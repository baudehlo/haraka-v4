import fs from 'node:fs'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { parseArgs } from 'node:util'
import type { AccountId } from '@haraka/core'
import { createFsBlobStore } from '@haraka/blob-fs'
import { createImapHandler } from '@haraka/imap'
import { messageIndexer } from '@haraka/message-index'
import {
  type BlobStore,
  createInProcessNotifier,
  createMemoryBlobStore,
  createMemoryDriver,
  createStoreService,
  type MailStoreDriver,
} from '@haraka/store'
import { createSqliteDriver } from '@haraka/store-sqlite'
import { createWireDriver } from '@haraka/wire'
import { fixtureSasl, driverOptions } from '../../packages/imap/test/support/fixtures.ts'
import { textLogger } from '../smtp/log.ts'
import { startLmtp } from './lmtp.ts'

/**
 * The IMAP server under test for imaptest, the Dovecot replay, the crash loop and the model test: the real session
 * and handler over store-sqlite + blob-fs (or the in-memory drivers), with a fixture SASL and a minimal LMTP.
 * Prints `{"ready":true,"imapPort":…,"lmtpPort":…}`.
 *
 * usage: node conformance/imap/server.ts --port 23143 --lmtp-port 23024 --store sqlite --data dir
 *   --users imaptest:pass,alice:a [--log file] [--mailboxes Archive]
 */
export interface RunningServer {
  readonly imapPort: number
  readonly lmtpPort: number
  close(): Promise<void>
}

export async function main(argv: string[]): Promise<RunningServer> {
  const { values } = parseArgs({
    args: argv,
    options: {
      port: { type: 'string', default: '23143' },
      'lmtp-port': { type: 'string', default: '23024' },
      store: { type: 'string', default: 'sqlite' },
      data: { type: 'string' },
      users: { type: 'string', default: 'imaptest:pass,alice:a,diffa:pass,diffb:pass' },
      log: { type: 'string' },
      level: { type: 'string', default: 'info' },
    },
  })
  const users = Object.fromEntries(
    values.users.split(',').map((u) => {
      const [name = '', pass = ''] = u.split(':')
      return [name, pass]
    }),
  )
  const out = values.log ? fs.createWriteStream(values.log, { flags: 'a' }) : null
  const log = textLogger((line) => out?.write(line), { scope: 'boot', origin: 'imap' }, values.level as 'info')
  let driver: MailStoreDriver
  let blobs: BlobStore
  if (values.store === 'memory') {
    driver = createMemoryDriver()
    blobs = createMemoryBlobStore()
  } else {
    const dir = values.data ?? fs.mkdtempSync('/tmp/haraka-imap-')
    driver = createSqliteDriver({ dir: path.join(dir, 'meta') })
    blobs = await createFsBlobStore({ dir: path.join(dir, 'blobs') })
  }
  const store = createStoreService({ driver, blobs, notifier: createInProcessNotifier(), indexer: messageIndexer })
  for (const name of Object.keys(users)) await store.ensureAccount(name as AccountId)
  const handler = createImapHandler({
    store,
    sasl: fixtureSasl(users, { plaintext: true }),
    settings: { loginRequiresTls: false },
  })
  const listener = await createWireDriver().listen(
    {
      options: driverOptions(Number(values.port), {
        listener: {
          name: 'imap' as never,
          protocol: 'imap',
          host: '0.0.0.0',
          port: Number(values.port),
          implicitTls: false,
        },
      }),
      handler,
      reusePort: false,
      backlog: 511,
    },
    log,
  )
  const lmtp = await startLmtp(
    Number(values['lmtp-port']),
    store,
    (rcpt) => {
      const local = rcpt.split('@')[0] ?? ''
      return Object.hasOwn(users, local) ? (local as AccountId) : null
    },
    log,
  )
  const lmtpPort = (lmtp.address() as AddressInfo).port
  const ready = { ready: true, imapPort: listener.info.port, lmtpPort }
  if (process.send) process.send(ready)
  process.stdout.write(`${JSON.stringify(ready)}\n`)
  return {
    imapPort: listener.info.port,
    lmtpPort,
    async close() {
      await listener.drain(100)
      await new Promise((r) => lmtp.close(r))
      await store.close()
      await driver.close()
      out?.end()
    },
  }
}

if (import.meta.main) await main(process.argv.slice(2))
