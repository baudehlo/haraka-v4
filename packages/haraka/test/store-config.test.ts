import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AccountId } from '@haraka/core'
import {
  createInProcessNotifier,
  createMemoryBlobStore,
  createMemoryDriver,
  createMemorySearchIndex,
  storeDriversExtensionPoint,
  storeServiceRef,
} from '@haraka/store'
import { definePlugin } from 'haraka'
import { createServer } from '../src/create-server.ts'
import { recordSink } from './support.ts'

const http = { main: { enabled: false } }

describe('store.ini selection', () => {
  it('drivers a plugin registers through storeDriversExtensionPoint, each with its own section as options', async () => {
    const options: Record<string, unknown> = {}
    const drivers = definePlugin({
      name: 'drivers',
      extends: ['haraka'],
      setup(env) {
        const point = env.extensionPoint(storeDriversExtensionPoint)
        point.mailStore('kv', (o) => {
          options.mailStore = o
          return createMemoryDriver()
        })
        point.blobStore('objects', () => createMemoryBlobStore())
        point.searchIndex('grep', () => createMemorySearchIndex())
        point.notifier('bus', () => createInProcessNotifier('bus'))
      },
    })
    const log = recordSink()
    const server = await createServer({
      config: {
        services: ['store'],
        plugins: ['drivers'],
        http,
        store: {
          main: { driver: 'kv', blob: 'objects', search: 'grep', notifier: 'bus' },
          kv: { shards: '3' },
          defaults: { mailboxes: 'INBOX,Sent,Spam' },
        },
      },
      plugins: [drivers],
      log: { sinks: [log], level: 'debug' },
    })
    try {
      assert.deepEqual(options.mailStore, { shards: '3' })
      assert.match(log.text(), /driver kv has no groupware driver/)
      const store = server.services.get(storeServiceRef)
      await store.ensureAccount('alice' as AccountId)
      const acc = await store.open('alice' as AccountId)
      const boxes = (await acc.mailboxes()).map((m) => [m.name, m.specialUse.join()])
      await acc.close()
      assert.deepEqual(boxes, [
        ['INBOX', ''],
        ['Sent', '\\Sent'],
        ['Spam', ''],
      ])
    } finally {
      await server.close()
    }
  })

  for (const [main, error] of [
    [{ driver: 'postgres' }, /driver = postgres needs \[postgres\] url/],
    [{ driver: 'memory', blob: 's3' }, /blob = s3 needs \[s3\] endpoint/],
    [{ driver: 'memory', blob: 'memory', search: 'postgres' }, /search = postgres needs \[postgres\] url/],
    [{ driver: 'memory', blob: 'memory', search: 'none', notifier: 'postgres' }, /notifier = postgres needs/],
    [{ driver: 'nosuch' }, /driver nosuch is not built in and no plugin registers it/],
  ] as const) {
    it(`refuses ${JSON.stringify(main)}`, async () => {
      await assert.rejects(createServer({ config: { services: ['store'], http, store: { main } } }), error)
    })
  }
})
