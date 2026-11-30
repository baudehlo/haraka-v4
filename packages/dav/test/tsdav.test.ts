import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { after, before, describe, it } from 'node:test'
import { createDAVClient } from 'tsdav'
import { wellKnownMounts } from '@haraka/dav'
import { card, davFixture, USERS } from './support.ts'

/** tsdav (MIT) as a real client: discovery, CRUD and sync against the handler on a node:http listener. */
describe('tsdav client', () => {
  const f = davFixture()
  const wellKnown = wellKnownMounts()
  let server: http.Server
  let base: string
  before(async () => {
    server = http.createServer(async (req, res) => {
      const url = `http://${req.headers.host}${req.url}`
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headersDistinct)) for (const x of v ?? []) headers.append(k, x)
      const body = req.method === 'GET' || req.method === 'HEAD' ? null : (Readable.toWeb(req) as ReadableStream)
      const request = new Request(url, {
        method: req.method,
        headers,
        body,
        ...(body && { duplex: 'half' }),
      } as RequestInit)
      const path = new URL(url).pathname
      const mount = wellKnown.find((m) => path.startsWith(m.prefix))
      const user =
        Buffer.from((headers.get('authorization') ?? '').slice(6), 'base64')
          .toString()
          .split(':')[0] ?? ''
      const response = mount
        ? await mount.handle(request, undefined)
        : await f.request(req.method as string, `${path}${new URL(url).search}`, {
            body: body === null ? undefined : new Uint8Array(await request.arrayBuffer()),
            headers: Object.fromEntries([...headers].filter(([k]) => k !== 'authorization' && k !== 'host')),
            user: user in USERS ? user : null,
          })
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  after(() => new Promise<void>((resolve) => server.close(() => resolve())))

  it('discovers the address book, creates, reads, updates, syncs and deletes cards', async () => {
    const client = await createDAVClient({
      serverUrl: `${base}/`,
      credentials: { username: 'alice', password: 'pw' },
      authMethod: 'Basic',
      defaultAccountType: 'carddav',
    })
    const books = await client.fetchAddressBooks()
    assert.equal(books.length, 1)
    const book = books[0] as (typeof books)[number]
    assert.equal(book.url, `${base}/dav/addressbooks/acct-alice/default/`)
    const created = await client.createVCard({ addressBook: book, filename: 'ts.vcf', vCardString: card('ts', 'Tess') })
    assert.equal(created.status, 201)
    const cards = await client.fetchVCards({ addressBook: book })
    assert.deepEqual(
      cards.map((c) => [c.url, c.data]),
      [[`${base}/dav/addressbooks/acct-alice/default/ts.vcf`, card('ts', 'Tess')]],
    )
    const first = cards[0] as (typeof cards)[number]
    const updated = await client.updateVCard({ vCard: { ...first, data: card('ts', 'Tess T') } })
    assert.equal(updated.status, 204)
    const stale = await client.updateVCard({ vCard: { ...first, data: card('ts', 'Lost') } })
    assert.equal(stale.status, 412)
    await client.createVCard({ addressBook: book, filename: 'two.vcf', vCardString: card('two', 'Two') })
    const changes = await client.syncCollection({
      url: book.url,
      props: { 'd:getetag': {} },
      syncLevel: 1,
      syncToken: book.syncToken as string,
    })
    assert.deepEqual(changes.map((c) => [c.href, typeof c.props?.getetag]).sort(), [
      ['/dav/addressbooks/acct-alice/default/ts.vcf', 'string'],
      ['/dav/addressbooks/acct-alice/default/two.vcf', 'string'],
    ])
    const [refreshed] = await client.fetchAddressBooks()
    assert.notEqual(refreshed?.syncToken, book.syncToken)
    assert.equal(await client.isCollectionDirty({ collection: book }).then((d) => d.isDirty), true)
    const fresh = await client.fetchVCards({ addressBook: book })
    const removed = await client.deleteVCard({
      vCard: fresh.find((c) => c.url.endsWith('two.vcf')) as (typeof fresh)[number],
    })
    assert.equal(removed.status, 204)
    assert.deepEqual(
      (await client.fetchVCards({ addressBook: book })).map((c) => c.url.split('/').pop()),
      ['ts.vcf'],
    )
  })
})
