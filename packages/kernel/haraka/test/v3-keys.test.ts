import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { createServer } from '../src/create-server.ts'
import { Client, recordSink } from './support.ts'

/** Boots a v3 install made of `files` (paths under the root), runs `use` with a client, then removes it all. */
async function v3Install(files: Record<string, string>, use: (c: Client) => Promise<void>): Promise<void> {
  const work = path.join(import.meta.dirname, '..', '..', '..', '..', '.work')
  fs.mkdirSync(work, { recursive: true })
  const root = fs.mkdtempSync(path.join(work, 'v3keys-'))
  const base: Record<string, string> = {
    'config/http.ini': '[main]\nenabled=false\n',
    'config/services': 'smtp\n',
    'config/me': 'mx.v3.test\n',
    'config/smtp.ini': 'listen=127.0.0.1:0\nhost_list=example.com\n',
  }
  for (const [f, src] of Object.entries({ ...base, ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true })
    fs.writeFileSync(path.join(root, f), src)
  }
  process.env.HARAKA = root
  process.env.HARAKA_TEST_ROOT = root
  const server = await createServer({ config: { dir: path.join(root, 'config') }, log: { sinks: [recordSink()] } })
  try {
    const [listener] = await server.listen()
    const c = await Client.connect(listener?.info.port ?? 0)
    try {
      await use(c)
    } finally {
      c.close()
    }
  } finally {
    await server.close()
    delete process.env.HARAKA
    delete process.env.HARAKA_TEST_ROOT
    fs.rmSync(root, { recursive: true, force: true })
  }
}

/** A v3 plugin that answers RCPT TO:<name@…> with DENY after `ms`. */
const slowPlugin = (name: string, ms: number) => `exports.hook_rcpt = function (next, connection, params) {
  if (params[0].user !== '${name}') return next()
  setTimeout(() => next(DENY, '${name} waited'), ${ms})
}
`

describe('v3 plugin timeouts', () => {
  it('<name>.timeout and timeout_ms= govern their plugin; the others keep plugin_timeout', async () => {
    await v3Install(
      {
        'plugins/own.js': slowPlugin('own', 300),
        'plugins/line.js': slowPlugin('line', 300),
        'plugins/plain.js': slowPlugin('plain', 300),
        'config/own.timeout': '2\n',
        'config/plugins': 'own\nline timeout_ms=2000\nplain\n',
        'config/smtp.ini': 'listen=127.0.0.1:0\nhost_list=example.com\nplugin_timeout=100ms\n',
      },
      async (c) => {
        await c.read()
        await c.send('EHLO client.test')
        await c.send('MAIL FROM:<a@b.test>')
        assert.equal(await c.send('RCPT TO:<own@example.com>'), '550 5.7.1 own waited')
        assert.equal(await c.send('RCPT TO:<line@example.com>'), '550 5.7.1 line waited')
        assert.match(await c.send('RCPT TO:<plain@example.com>'), /^451 /)
      },
    )
  })

  it('config/plugin_timeout is the default of every plugin, unless smtp.ini sets plugin_timeout', async () => {
    const files = {
      'plugins/plain.js': slowPlugin('plain', 300),
      'config/plugin_timeout': '0.1\n',
      'config/plugins': 'plain\n',
    }
    const plain = async (c: Client) => {
      await c.read()
      await c.send('EHLO client.test')
      await c.send('MAIL FROM:<a@b.test>')
      return c.send('RCPT TO:<plain@example.com>')
    }
    await v3Install(files, async (c) => assert.match(await plain(c), /^451 /))
    await v3Install(
      { ...files, 'config/smtp.ini': 'listen=127.0.0.1:0\nhost_list=example.com\nplugin_timeout=2s\n' },
      async (c) => assert.equal(await plain(c), '550 5.7.1 plain waited'),
    )
  })

  it('timeout 0: no timeout of its own, the phase deadline still ends it', async () => {
    await v3Install(
      {
        'plugins/plain.js': slowPlugin('plain', 300),
        'config/plain.timeout': '0\n',
        'config/plugins': 'plain\n',
        'config/smtp.ini': 'listen=127.0.0.1:0\nhost_list=example.com\nplugin_timeout=100ms\n',
      },
      async (c) => {
        await c.read()
        await c.send('EHLO client.test')
        await c.send('MAIL FROM:<a@b.test>')
        assert.match(await c.send('RCPT TO:<plain@example.com>'), /^451 /)
      },
    )
  })
})
