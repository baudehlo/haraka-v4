import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, type Server } from 'haraka'
import { memoryQueue } from '../../../../conformance/outbound/memory-queue.ts'

const repo = fileURLToPath(new URL('../../../../', import.meta.url))
export const ALICE = { username: 'alice@suite.test', password: 'alice-dev-password' }

const basic = `Basic ${Buffer.from(`${ALICE.username}:${ALICE.password}`).toString('base64')}`

/** One JMAP request as alice, for seeding. */
export async function jmap(base: string, calls: unknown[]): Promise<[string, Record<string, unknown>, string][]> {
  const res = await fetch(`${base}/jmap/api`, {
    method: 'POST',
    headers: { authorization: basic, 'content-type': 'application/json' },
    body: JSON.stringify({
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail', 'urn:ietf:params:jmap:submission'],
      methodCalls: calls,
    }),
  })
  if (!res.ok) throw new Error(`JMAP ${res.status}: ${await res.text()}`)
  return ((await res.json()) as { methodResponses: [string, Record<string, unknown>, string][] }).methodResponses
}

/**
 * The real suite: s-server's createServer with the store, @haraka/auth (directory, web sessions), @haraka/jmap and
 * @haraka/webmail on an OS-chosen port (N8), from a copy of examples/suite. The browser signs in through `/auth`
 * (cookie + CSRF token); the seeding below uses HTTP Basic, which s-auth also accepts.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const root = await mkdtemp(path.join(tmpdir(), 'webmail-suite-'))
  try {
    return await start(root)
  } catch (err) {
    await rm(root, { recursive: true, force: true })
    throw err
  }
}

async function start(root: string): Promise<() => Promise<void>> {
  await cp(path.join(repo, 'examples/suite'), root, { recursive: true })
  await symlink(path.join(repo, 'node_modules'), path.join(root, 'node_modules'))
  const conf = (f: string, text: string) => writeFile(path.join(root, 'config', f), text)
  // The example pins JMAP's public URL to its fixed port; without it the session URLs follow the request's origin.
  await rm(path.join(root, 'config', 'jmap.ini'), { force: true })
  await conf('services', 'store\n@haraka/auth\n@haraka/jmap\n@haraka/webmail\n')
  await conf(
    'auth.ini',
    `[main]\nscrypt_cost=10\n\n[directory]\npath=${root}/data/directory.sqlite\n\n[bootstrap]\naccounts=${root}/config/accounts.json\n`,
  )
  await conf('http.ini', '[main]\nhost=127.0.0.1\nport=0\n')
  await conf(
    'store.ini',
    `[main]\ndriver=sqlite\nblob=fs\n\n[processes]\ncount=0\n\n[sqlite]\ndir=${root}/data/accounts\n\n[fs]\ndir=${root}/data/blobs\n`,
  )
  await conf('webmail.ini', '[main]\ntitle=Suite Mail\n')
  await conf('log.ini', '[main]\nlevel=warn\n')
  // The suite has no queue service yet; submissions go to an in-memory queue (nothing is delivered onward).
  const server: Server = await createServer({ config: { dir: path.join(root, 'config') }, queue: memoryQueue() })
  await server.listen()
  const http = server.http
  if (http === null) throw new Error('no HTTP listener')
  const base = `http://127.0.0.1:${http.port}`
  process.env.WEBMAIL_SUITE_URL = base
  await seed(base)
  return async () => {
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
}

async function seed(base: string): Promise<void> {
  const session = (await (await fetch(`${base}/.well-known/jmap`, { headers: { authorization: basic } })).json()) as {
    primaryAccounts: Record<string, string>
  }
  const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail']
  const [[, boxes]] = (await jmap(base, [['Mailbox/get', { accountId, properties: ['role', 'name'] }, 'm']])) as [
    [string, { list: { id: string; role: string | null }[] }, string],
  ]
  if (boxes.list === undefined) throw new Error(`Mailbox/get failed: ${JSON.stringify(boxes)}`)
  const inbox = boxes.list.find((m) => m.role === 'inbox')?.id
  if (inbox === undefined) throw new Error(`no inbox in ${JSON.stringify(boxes)}`)
  const create: Record<string, unknown> = {}
  const people = ['Bob Builder <bob@suite.test>', 'Carol Danvers <carol@example.org>', 'Dave Lister <dave@example.net>']
  for (let i = 0; i < 30; i++) {
    const [name, email] = (people[i % people.length] as string).split(/ <|>/) as [string, string]
    create[`e${i}`] = {
      mailboxIds: { [inbox]: true },
      keywords: i < 25 ? { $seen: true } : {},
      from: [{ name, email }],
      to: [{ name: 'Alice', email: ALICE.username }],
      subject: i === 7 ? 'Hostile HTML' : `Suite message ${i}`,
      receivedAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().replace(/\.\d+Z$/, 'Z'),
      ...(i === 7
        ? {
            htmlBody: [{ partId: 'h', type: 'text/html' }],
            bodyValues: {
              h: {
                value:
                  '<p>Hi <a href="https://example.com/">link</a></p><img src="https://tracker.example/p.gif"><script>parent.pwned=1</script>',
              },
            },
          }
        : {
            textBody: [{ partId: 't', type: 'text/plain' }],
            bodyValues: { t: { value: `Body of suite message ${i}\n\n> quoted\n` } },
          }),
    }
  }
  const [name, res] = (await jmap(base, [['Email/set', { accountId, create }, 's']]))[0] as [
    string,
    Record<string, unknown>,
    string,
  ]
  const notCreated = (res as { notCreated?: Record<string, unknown> }).notCreated
  if (name !== 'Email/set' || (notCreated && Object.keys(notCreated).length))
    throw new Error(`seed failed: ${JSON.stringify(res).slice(0, 500)}`)
}
