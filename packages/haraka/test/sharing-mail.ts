import type { AccountId, MailboxId, PrincipalId, TenantId, Uid } from '@haraka/core'
import { directoryServiceRef, saslServiceRef } from '@haraka/auth'
import { metadataScriptStore } from '@haraka/sieve'
import {
  type Actor,
  type MailView,
  type SharingService,
  sharingServiceRef,
  type StoreService,
  storeServiceRef,
  uidRange,
} from '@haraka/store'
import { memoryQueue } from '../../deliver/test/support/memory-queue.ts'
import { fixtureSasl } from '../../imap/test/support/fixtures.ts'
import { castDirectory, PEOPLE, type Who } from '../../imap/test/support/sharing.ts'
import { Client, type Started, start } from './support.ts'

const T1 = 't1' as TenantId
const T2 = 't2' as TenantId

/**
 * The sharing cast (packages/imap/test/support/sharing.ts) behind SMTP and local delivery: a composed server (store +
 * smtp + deliver through createServer) whose directory makes t1.example and t2.example local. Listeners: `submission`
 * (auth required: sender check on by default), `mx` (auth optional: off), `relay` (auth optional, `sender_check =
 * true`), `loose` (auth required, `sender_check = false`).
 */
export interface MailServer {
  readonly started: Started
  readonly store: StoreService
  readonly sharing: SharingService
  actor(who: Who | 'support'): Promise<Actor>
  /** The owner's view of its account. */
  own(who: Who | 'support'): Promise<MailView>
  port(listener: 'submission' | 'mx' | 'relay' | 'loose'): number
  /** Makes `source` the active Sieve script of `who`'s account. */
  sieve(who: Who | 'support', source: string): Promise<void>
  /**
   * One message over SMTP: AUTH as `as` (if given), MAIL, RCPT, DATA. Resolves with the first reply that is not 2xx/3xx,
   * else the reply to the end of DATA.
   */
  send(opts: {
    readonly listener?: 'submission' | 'mx' | 'relay' | 'loose'
    readonly as?: Who
    readonly mailFrom: string
    readonly to: string
    readonly headers: string
  }): Promise<string>
  /** The texts of the messages in `who`'s mailbox `name`, once there are `want` (or after ~3 s). */
  messages(who: Who | 'support', name: string, want?: number): Promise<string[]>
  close(): Promise<void>
}

export async function startMailServer(store: Record<string, unknown> = {}): Promise<MailServer> {
  const cast = castDirectory()
  const directory = {
    ...cast,
    domain: async (name: string) =>
      name === 't1.example' || name === 't2.example'
        ? { name, kind: 'local' as const, tenant: name === 't1.example' ? T1 : T2 }
        : null,
  }
  const listener = (auth: string, more: Record<string, unknown> = {}) => ({
    host: '127.0.0.1',
    port: 0,
    tls: 'none',
    auth,
    ...more,
  })
  const started = await start(
    {
      services: ['store', 'smtp', 'deliver'],
      store: { main: { driver: 'memory', blob: 'memory', search: 'none' }, ...store },
      smtp: {
        'listener:submission': listener('required'),
        'listener:mx': listener('optional'),
        'listener:relay': listener('optional', { sender_check: true }),
        'listener:loose': listener('required', { sender_check: false }),
      },
    },
    {
      queue: memoryQueue(),
      services: [
        { ref: directoryServiceRef, impl: directory as never },
        {
          ref: saslServiceRef,
          impl: fixtureSasl(Object.fromEntries(PEOPLE.map((p) => [p, 'pw'])), { plaintext: true }),
        },
      ],
    },
  )
  const server = started.server
  const storeService = server.services.get(storeServiceRef)
  for (const a of [...PEOPLE, 'support']) await storeService.ensureAccount(a as AccountId)
  const sharing = server.services.get(sharingServiceRef)
  const scripts = metadataScriptStore(storeService)
  const actor = (who: Who | 'support') => sharing.actor(who as string as PrincipalId)
  const port = (name: string) => server.listeners.find((l) => l.name === name)?.port as number

  async function messages(who: Who | 'support', name: string, want = 1): Promise<string[]> {
    for (let i = 0; ; i++) {
      const acc = await storeService.open(who as string as AccountId)
      try {
        const box = (await acc.mailboxes()).find((m) => m.name === name)
        if (box && ((await acc.status(box.id)).messages >= want || i >= 150)) {
          const out: string[] = []
          for await (const page of acc.fetchMeta(
            box.id as MailboxId,
            uidRange(1 as Uid, 0xffffffff as Uid),
            ['blob', 'size'],
            {},
          ))
            for (const m of page) {
              const raw = await acc.openPart({
                blob: m.blob as NonNullable<typeof m.blob>,
                start: 0,
                end: m.size as number,
              })
              out.push(await new Response(raw).text())
            }
          return out
        }
        if (i >= 150) return []
      } finally {
        await acc.close()
      }
      await new Promise((r) => setTimeout(r, 20))
    }
  }

  return {
    started,
    store: storeService,
    sharing,
    actor,
    own: async (who) => sharing.openMail(await actor(who), who as string as AccountId),
    port,
    async sieve(who, source) {
      const s = await scripts.put(who as string as AccountId, 'main', source)
      await scripts.activate(who as string as AccountId, s.id)
    },
    async send(o) {
      const c = await Client.connect(port(o.listener ?? 'submission'))
      try {
        await c.read()
        await c.send('EHLO client.test')
        if (o.as) {
          const auth = await c.send(`AUTH PLAIN ${Buffer.from(`\0${o.as}\0pw`).toString('base64')}`)
          if (!auth.startsWith('235')) return auth
        }
        for (const cmd of [`MAIL FROM:<${o.mailFrom}>`, `RCPT TO:<${o.to}>`, 'DATA']) {
          const reply = await c.send(cmd)
          if (!/^[23]/.test(reply)) return reply
        }
        c.write(`${o.headers}Message-ID: <${Math.random().toString(36).slice(2)}@client.test>\r\n\r\nbody\r\n.\r\n`)
        return await c.read()
      } finally {
        c.close()
      }
    },
    messages,
    close: () => started.stop(),
  }
}
