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

  it('creates a calendar, stores, queries by time range, updates and deletes events', async () => {
    const client = await createDAVClient({
      serverUrl: `${base}/`,
      credentials: { username: 'user02', password: 'user02' },
      authMethod: 'Basic',
      defaultAccountType: 'caldav',
    })
    const made = await client.makeCalendar({
      url: `${base}/dav/calendars/user02/work/`,
      props: { displayname: 'Work' },
    })
    assert.equal(made[0]?.ok, true)
    const calendars = await client.fetchCalendars()
    const work = calendars.find((c) => c.url.endsWith('/work/'))
    assert.ok(work)
    assert.equal(work.displayName, 'Work')
    const ics = (uid: string, day: string) =>
      `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//EN\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20260101T000000Z\r\nDTSTART:2026${day}T090000Z\r\nDTEND:2026${day}T100000Z\r\nSUMMARY:${uid}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
    assert.equal(
      (await client.createCalendarObject({ calendar: work, filename: 'a.ics', iCalString: ics('a', '0302') })).status,
      201,
    )
    assert.equal(
      (await client.createCalendarObject({ calendar: work, filename: 'b.ics', iCalString: ics('b', '0410') })).status,
      201,
    )
    const march = await client.fetchCalendarObjects({
      calendar: work,
      timeRange: { start: '2026-03-01T00:00:00Z', end: '2026-04-01T00:00:00Z' },
    })
    assert.deepEqual(
      march.map((o) => o.url.split('/').pop()),
      ['a.ics'],
    )
    const all = await client.fetchCalendarObjects({ calendar: work })
    assert.equal(all.length, 2)
    const a = all.find((o) => o.url.endsWith('a.ics')) as (typeof all)[number]
    assert.equal(a.data, ics('a', '0302'))
    assert.equal((await client.updateCalendarObject({ calendarObject: { ...a, data: ics('a', '0303') } })).status, 204)
    const multi = await client.calendarMultiGet({
      url: work.url,
      props: { 'd:getetag': {}, 'c:calendar-data': {} },
      objectUrls: [a.url],
      depth: '1',
    })
    assert.match(String(multi[0]?.props?.calendarData), /20260303T090000Z/)
    const fresh = (await client.fetchCalendarObjects({ calendar: work })).find((o) => o.url === a.url) as typeof a
    assert.equal((await client.deleteCalendarObject({ calendarObject: a })).status, 412)
    assert.equal((await client.deleteCalendarObject({ calendarObject: fresh })).status, 204)
    assert.equal((await client.fetchCalendarObjects({ calendar: work })).length, 1)
  })
})
