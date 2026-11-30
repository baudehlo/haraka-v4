import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { calendarTools, contactTools, filterTools, localDateTime } from '../src/jmap/pim.ts'
import { ToolError } from '../src/tools.ts'
import { principalFromDirectory } from '@haraka/jmap'
import { ALICE, call, caller, type World, world } from './support.ts'

const principal = principalFromDirectory(ALICE) as NonNullable<ReturnType<typeof principalFromDirectory>>

describe('calendar tools', () => {
  let w: World
  before(async () => {
    w = await world()
  })
  after(() => w.close())
  const server = () => w.server(calendarTools(w.jmap))
  const rw = caller(['calendar:write'])

  it('creates, lists (expanded), updates and deletes events, and reports free/busy', async () => {
    const s = server()
    const cals = await call(s, rw, 'calendar_list_calendars')
    assert.equal(cals.isError, false, cals.content[0]?.text)
    assert.ok(cals.structuredContent.calendars.length >= 1)
    const a = await call(s, rw, 'calendar_create_event', {
      title: 'Standup',
      start: '2026-12-01T09:00',
      timeZone: 'Europe/London',
      duration: 'PT30M',
      location: 'Room 1',
    })
    assert.equal(a.isError, false, a.content[0]?.text)
    const b = await call(s, rw, 'calendar_create_event', {
      title: 'Review',
      start: '2026-12-01T09:15',
      duration: 'PT1H',
    })
    await call(s, rw, 'calendar_create_event', { title: 'Holiday', start: '2026-12-02', busy: false })
    const list = await call(s, rw, 'calendar_list_events', { after: '2026-12-01', before: '2026-12-03' })
    assert.equal(list.structuredContent.contentTrust, 'untrusted')
    assert.deepEqual(
      list.structuredContent.events.map((e: { title: string }) => e.title),
      ['Standup', 'Review', 'Holiday'],
    )
    const standup = list.structuredContent.events[0]
    assert.equal(standup.location, 'Room 1')
    assert.equal(standup.utcStart, '2026-12-01T09:00:00Z')
    assert.equal(list.structuredContent.events[2].allDay, true)
    const fb = await call(s, rw, 'calendar_free_busy', { after: '2026-12-01', before: '2026-12-03' })
    assert.deepEqual(fb.structuredContent.busy, [{ start: '2026-12-01T09:00:00Z', end: '2026-12-01T10:15:00Z' }])
    const moved = await call(s, rw, 'calendar_update_event', {
      eventId: b.structuredContent.eventId,
      start: '2026-12-01T14:00',
      title: 'Review 2',
      location: '',
    })
    assert.equal(moved.isError, false, moved.content[0]?.text)
    const fb2 = await call(s, rw, 'calendar_free_busy', { after: '2026-12-01', before: '2026-12-03' })
    assert.equal(fb2.structuredContent.busy.length, 2)
    const del = await call(s, rw, 'calendar_delete_event', { eventId: a.structuredContent.eventId })
    assert.equal(del.structuredContent.deleted, true)
    const text = await call(s, rw, 'calendar_list_events', {
      after: '2026-12-01',
      before: '2026-12-03',
      text: 'review',
      limit: 5,
    })
    assert.deepEqual(
      text.structuredContent.events.map((e: { title: string }) => e.title),
      ['Review 2'],
    )
  })

  it('reports bad input as tool errors', async () => {
    const s = server()
    const err = async (name: string, args: Record<string, unknown>, re: RegExp) =>
      assert.match((await call(s, rw, name, args)).content[0]?.text ?? '', re)
    await err('calendar_create_event', { title: 'x', start: 'tomorrow' }, /not a local date-time/)
    await err(
      'calendar_create_event',
      { title: 'x', start: '2026-12-01T10:00', duration: '1h' },
      /not an ISO 8601 duration/,
    )
    await err('calendar_create_event', { title: 'x', start: '2026-12-01T10:00', calendarId: 'nope' }, /not created/)
    await err('calendar_update_event', { eventId: 'nope' }, /nothing to change/)
    await err(
      'calendar_update_event',
      { eventId: 'nope', title: 'y', timeZone: 'Etc/UTC', busy: true, description: 'd' },
      /not updated/,
    )
    await err('calendar_delete_event', { eventId: 'nope' }, /not deleted/)
    await err('calendar_free_busy', { after: '2026-12-01' }, /required/)
    await err('calendar_list_events', { after: '1900-01-01', before: '2100-01-01' }, /expandDurationTooLarge/)
  })

  it('expands recurring series, reads events other clients wrote, and merges contained busy time', async () => {
    const s = server()
    const cal = (await call(s, rw, 'calendar_list_calendars')).structuredContent.calendars[0].id
    const raw = await w.jmap.call(principal, {
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:calendars'],
      methodCalls: [
        [
          'CalendarEvent/set',
          {
            accountId: principal.accountId,
            create: {
              r: {
                calendarIds: { [cal]: true },
                start: '2027-01-04T08:00:00',
                timeZone: 'Etc/UTC',
                duration: 'PT4H',
                recurrenceRule: { '@type': 'RecurrenceRule', frequency: 'daily', count: 3 },
              },
            },
          },
          's',
        ],
      ],
    })
    assert.ok(((raw.methodResponses[0] as readonly unknown[])[1] as { created: object }).created)
    await call(s, rw, 'calendar_create_event', { title: 'Inside', start: '2027-01-04T09:00', calendarId: cal })
    const list = await call(s, rw, 'calendar_list_events', {
      after: '2027-01-04',
      before: '2027-01-06',
      timeZone: 'Europe/Paris',
      calendarId: cal,
    })
    const series = list.structuredContent.events.filter((e: { seriesId?: string }) => e.seriesId)
    assert.equal(series.length, 2, JSON.stringify(list.structuredContent.events))
    assert.equal(series.length, 2)
    assert.equal(series[0].title, '')
    const fb = await call(s, rw, 'calendar_free_busy', { after: '2027-01-04', before: '2027-01-05' })
    assert.deepEqual(fb.structuredContent.busy, [{ start: '2027-01-04T08:00:00Z', end: '2027-01-04T12:00:00Z' }])
  })

  it('reads local date-times', () => {
    assert.equal(localDateTime('2026-01-02'), '2026-01-02T00:00:00')
    assert.equal(localDateTime('2026-01-02T03:04'), '2026-01-02T03:04:00')
    assert.equal(localDateTime('2026-01-02T03:04:05'), '2026-01-02T03:04:05')
    assert.throws(() => localDateTime('2026-01-02T03:04:05Z'), ToolError)
  })
})

describe('contact tools', () => {
  let w: World
  before(async () => {
    w = await world()
  })
  after(() => w.close())

  it('creates, searches and updates contacts', async () => {
    const s = w.server(contactTools(w.jmap))
    const rw = caller(['contacts:write'])
    const c = await call(s, rw, 'contacts_create', {
      name: 'Carol Jones',
      emails: ['carol@example.org'],
      phones: ['+44 20 7946 0000'],
      organization: 'Example Ltd',
      notes: 'met at the conference',
    })
    assert.equal(c.isError, false, c.content[0]?.text)
    const found = await call(s, rw, 'contacts_search', { text: 'carol' })
    assert.equal(found.structuredContent.contentTrust, 'untrusted')
    assert.deepEqual(found.structuredContent.contacts[0], {
      id: c.structuredContent.contactId,
      name: 'Carol Jones',
      emails: ['carol@example.org'],
      phones: ['+44 20 7946 0000'],
      organizations: ['Example Ltd'],
      notes: ['met at the conference'],
    })
    const u = await call(s, rw, 'contacts_update', {
      contactId: c.structuredContent.contactId,
      emails: ['cj@example.org'],
      organization: '',
    })
    assert.equal(u.isError, false, u.content[0]?.text)
    const all = await call(s, rw, 'contacts_search', {})
    assert.deepEqual(all.structuredContent.contacts[0].emails, ['cj@example.org'])
    assert.deepEqual(all.structuredContent.contacts[0].organizations, [])
    assert.match((await call(s, rw, 'contacts_update', { contactId: 'x' })).content[0]?.text ?? '', /nothing to change/)
    const books = await w.jmap.call(principal, {
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:contacts'],
      methodCalls: [['AddressBook/get', { accountId: principal.accountId }, 'b']],
    })
    const book = ((books.methodResponses[0] as readonly unknown[])[1] as { list: { id: string }[] }).list[0]
      ?.id as string
    await w.jmap.call(principal, {
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:contacts'],
      methodCalls: [
        [
          'ContactCard/set',
          {
            accountId: principal.accountId,
            create: {
              k: {
                addressBookIds: { [book]: true },
                name: {
                  components: [
                    { kind: 'given', value: 'Dora' },
                    { kind: 'surname', value: 'Explorer' },
                  ],
                },
                organizations: { o: { units: [{ name: 'Maps' }] } },
              },
            },
          },
          's',
        ],
      ],
    })
    const dora = (await call(s, rw, 'contacts_search', { text: 'dora', limit: 5 })).structuredContent.contacts[0]
    assert.equal(dora.name, 'Dora Explorer')
    assert.deepEqual(dora.organizations, [null])
    assert.match(
      (await call(s, rw, 'contacts_update', { contactId: 'x', notes: '' })).content[0]?.text ?? '',
      /not updated/,
    )
  })
})

describe('filter tools', () => {
  let w: World
  before(async () => {
    w = await world()
  })
  after(() => w.close())

  it('creates, reads and replaces the active Sieve script, refusing invalid source', async () => {
    const s = w.server(filterTools(w.jmap))
    const rw = caller(['filters:write'])
    const empty = await call(s, rw, 'filters_get')
    assert.deepEqual(empty.structuredContent, { scripts: [], name: null, source: null })
    const src = 'require "fileinto";\nif header :contains "subject" "invoice" { fileinto "Invoices"; }\n'
    const u = await call(s, rw, 'filters_update', { source: src })
    assert.equal(u.isError, false, u.content[0]?.text)
    assert.equal(u.structuredContent.name, 'haraka-mcp')
    const got = await call(s, rw, 'filters_get')
    assert.equal(got.structuredContent.source, src)
    assert.deepEqual(got.structuredContent.scripts, [{ name: 'haraka-mcp', active: true }])
    const bad = await call(s, rw, 'filters_update', { source: 'if nonsense {' })
    assert.match(bad.content[0]?.text ?? '', /invalid Sieve/)
    const v2 = await call(s, rw, 'filters_update', { source: 'keep;\n' })
    assert.equal(v2.structuredContent.name, 'haraka-mcp')
    assert.equal((await call(s, rw, 'filters_get', { name: 'haraka-mcp' })).structuredContent.source, 'keep;\n')
    assert.match((await call(s, rw, 'filters_get', { name: 'nope' })).content[0]?.text ?? '', /no script/)
    const named = await call(s, rw, 'filters_update', { source: 'keep;\n', name: 'other' })
    assert.equal(named.structuredContent.name, 'other')
  })
})
