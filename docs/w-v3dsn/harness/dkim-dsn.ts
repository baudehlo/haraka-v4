import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { dnsServiceRef } from '@haraka/core'
import { waitFor } from '@haraka/testing'
import { definePlugin } from 'haraka'
import { dkimVerify } from 'mailauth/lib/dkim/verify.js'
import { zoneResolver } from '../../../conformance/outbound/fake-dns.ts'
import { memoryQueue } from '../../../conformance/outbound/memory-queue.ts'
import { startSink } from '../../../conformance/outbound/sink.ts'
import { createServer } from '../../../packages/kernel/haraka/src/create-server.ts'
import { Client, recordSink } from '../../../packages/kernel/haraka/test/support.ts'

/**
 * npm haraka-plugin-dkim signing a v4 DSN through `pre_send_trans_email`, with its own key layout
 * (`config/dkim/<domain>/{private,selector}`); mailauth verifies the signature. Prints the result.
 *
 *   node docs/w-v3dsn/harness/dkim-dsn.ts <npm-root>
 *
 * <npm-root>/node_modules holds the plugin (npm install haraka-plugin-dkim@1.3.3).
 */
async function run(npmRoot: string): Promise<string> {
  const work = path.resolve(import.meta.dirname, '..', '..', '..', '.work')
  fs.mkdirSync(work, { recursive: true })
  const root = fs.mkdtempSync(path.join(work, 'dkim-dsn-'))
  const sink = await startSink({
    onRcpt: (to) => (to.startsWith('bad') ? { code: 550, enhanced: '5.1.1', lines: ['no'] } : undefined),
  })
  let server: Awaited<ReturnType<typeof createServer>> | undefined
  try {
    const cfg = path.join(root, 'config')
    const keys = path.join(cfg, 'dkim', 'dkimtest.example')
    fs.mkdirSync(keys, { recursive: true })
    fs.symlinkSync(path.join(npmRoot, 'node_modules'), path.join(root, 'node_modules'))
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    fs.writeFileSync(path.join(keys, 'private'), privateKey.export({ type: 'pkcs1', format: 'pem' }))
    fs.writeFileSync(path.join(keys, 'selector'), 'v3sel\n')
    const files: Record<string, string> = {
      // MAILER-DAEMON@mail.dkimtest.example: the plugin walks up to the dkimtest.example keys, as v3 did
      me: 'mail.dkimtest.example\n',
      services: 'smtp\noutbound\n',
      plugins: 'relay_all\ndkim\n',
      'dkim.ini': '[sign]\nenabled=true\n[verify]\nenabled=false\n',
      'smtp.ini': '[main]\n[listener:mx]\nhost=127.0.0.1\nport=0\ntls=none\n',
      'http.ini': '[main]\nenabled=false\n',
      'outbound.ini': `[main]\npoll=50ms\nlocal_mx_ok=true\n[tls]\nmode=none\n[relay]\nhost=127.0.0.1\nport=${sink.port}\n`,
    }
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(cfg, f), text)
    process.env.HARAKA = root
    const relay = definePlugin({ name: 'relay_all', hooks: { connect: (ctx) => void ctx.session.setRelaying(true) } })
    server = await createServer({
      config: { dir: cfg },
      plugins: [relay],
      queue: memoryQueue(),
      services: [{ ref: dnsServiceRef, impl: zoneResolver({}) }],
      log: { sinks: [recordSink()] },
    })
    const port = (await server.listen())[0]?.info.port as number
    const c = await Client.connect(port)
    await c.read()
    await c.send('EHLO c.test')
    await c.send('MAIL FROM:<sender@src.test>')
    await c.send('RCPT TO:<bad@far.test>')
    await c.send('DATA')
    c.write('From: <sender@src.test>\r\nSubject: x\r\n\r\nbody\r\n.\r\n')
    await c.read()
    c.close()
    const dsn = await waitFor(() => sink.messages.find((m) => m.body.includes('Final-Recipient')), 'the DSN')
    const p = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    const resolver = async (name: string, type: string) => {
      if (type === 'TXT' && name === 'v3sel._domainkey.dkimtest.example') return [[`v=DKIM1; k=rsa; p=${p}`]]
      throw Object.assign(new Error(`no ${type} ${name}`), { code: 'ENOTFOUND' })
    }
    const verified = await dkimVerify(dsn.body, { resolver })
    return verified.results
      .map((r: { signingDomain?: string; selector?: string; status: { result: string } }) =>
        [r.signingDomain, r.selector, r.status.result].join(' '),
      )
      .join('\n')
  } finally {
    await server?.close()
    await sink.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [npmRoot] = process.argv.slice(2)
  if (!npmRoot) throw new Error('usage: dkim-dsn.ts <npm-root>')
  process.stdout.write(`${await run(path.resolve(npmRoot))}\n`)
  process.exit(0)
}
