import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createDAVClient } from 'tsdav'
import { type DavTestServer, startDavServer } from '../../../conformance/dav/server.ts'
import { card } from './support.ts'

/** tsdav (MIT) as a real client: discovery, CRUD and sync against the conformance DAV server. */
describe('tsdav client', () => {
  let server: DavTestServer
  let base: string
  before(async () => {
    server = await startDavServer()
    base = server.url
  })
  after(() => server.close())

  it('discovers the address book, creates, reads, updates, syncs and deletes cards', async () => {
    const client = await createDAVClient({
      serverUrl: `${base}/`,
      credentials: { username: 'user01', password: 'user01' },
      authMethod: 'Basic',
      defaultAccountType: 'carddav',
    })
    const books = await client.fetchAddressBooks()
    assert.equal(books.length, 1)
    const book = books[0] as (typeof books)[number]
    assert.equal(book.url, `${base}/dav/addressbooks/user01/default/`)
    const created = await client.createVCard({ addressBook: book, filename: 'ts.vcf', vCardString: card('ts', 'Tess') })
    assert.equal(created.status, 201)
    const cards = await client.fetchVCards({ addressBook: book })
    assert.deepEqual(
      cards.map((c) => [c.url, c.data]),
      [[`${base}/dav/addressbooks/user01/default/ts.vcf`, card('ts', 'Tess')]],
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
      ['/dav/addressbooks/user01/default/ts.vcf', 'string'],
      ['/dav/addressbooks/user01/default/two.vcf', 'string'],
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
