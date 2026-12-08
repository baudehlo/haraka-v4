import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QueueId } from '@haraka/core'
import { dsnEvents, endedEvents, eventId, queuedEvents } from '../src/index.ts'
import { item } from './support/index.ts'

const NOW = Date.UTC(2026, 11, 8, 12, 0, 0, 5)

test('queued: one event per recipient, local items left out', () => {
  const remote = item(
    {
      tenant: 'acme' as never,
      destination: { class: 'remote', domain: 'example.net', transport: 'smtp', relay: null, lane: 'l1' },
    },
    ['b@example.net', 'c@example.net'],
  )
  const local = item({
    id: 'Q2' as QueueId,
    destination: { class: 'local', domain: 'here', transport: 'store', relay: null },
  })
  const events = queuedEvents({ items: [remote, local], messageId: '<m@x>' }, NOW)
  assert.deepEqual(events[0], {
    v: 1,
    id: eventId('queued', 'Q1', 0, 'b@example.net'),
    time: '2026-12-08T12:00:00.005Z',
    type: 'queued',
    queueId: 'Q1',
    messageId: '<m@x>',
    traceId: 't1',
    tenant: 'acme',
    sender: 'a@example.org',
    recipient: 'b@example.net',
    attempt: 0,
    destination: { domain: 'example.net', class: 'remote', mx: null, ip: null, site: null },
    source: null,
    lane: 'l1',
    reply: null,
  })
  assert.deepEqual(
    events.map((e) => e.recipient),
    ['b@example.net', 'c@example.net'],
  )
})

test('ended: reply, host, site, source and the next attempt; the reply text is capped', () => {
  const [deferred] = endedEvents(
    'deferred',
    {
      item: item({ mailFrom: { ...item().mailFrom, address: '' } }),
      attempt: 2,
      messageId: null,
      recipients: [
        {
          address: 'b@example.net',
          reply: { code: 451, enhanced: '4.7.1', lines: ['slow', 'down'] },
          host: 'mx.example.net',
        },
      ],
      ip: '192.0.2.7',
      site: 'site:google',
      source: 'ip1',
      nextAttemptAt: NOW + 60_000,
    },
    NOW,
  )
  assert.deepEqual(
    [
      deferred?.sender,
      deferred?.attempt,
      deferred?.reply,
      deferred?.destination,
      deferred?.source,
      deferred?.nextAttempt,
    ],
    [
      '',
      2,
      { code: 451, enhanced: '4.7.1', text: 'slow down' },
      { domain: 'example.net', class: 'remote', mx: 'mx.example.net', ip: '192.0.2.7', site: 'site:google' },
      'ip1',
      '2026-12-08T12:01:00.005Z',
    ],
  )
  const [bounced] = endedEvents(
    'bounced',
    {
      item: item(),
      attempt: 1,
      messageId: '<m@x>',
      recipients: [{ address: 'b@example.net', reply: { code: 550, lines: ['x'.repeat(10_000)] }, host: null }],
      ip: '192.0.2.7',
      site: null,
      source: null,
    },
    NOW,
  )
  assert.equal(bounced?.reply?.text.length, 4096)
  assert.equal(bounced?.reply?.enhanced, null)
  assert.deepEqual([bounced?.destination.mx, bounced?.destination.ip], [null, null])
  assert.equal('nextAttempt' in (bounced as object), false)
})

test('ids: the same event always has the same id; any difference gives another', () => {
  const ended = (attempt: number, address = 'b@example.net') =>
    endedEvents(
      'delivered',
      {
        item: item(),
        attempt,
        messageId: null,
        recipients: [{ address, reply: { code: 250, lines: ['ok'] }, host: 'mx' }],
        ip: null,
        site: null,
        source: null,
      },
      NOW,
    )[0]?.id
  assert.equal(ended(1), ended(1))
  assert.match(ended(1) as string, /^[0-9a-f]{32}$/)
  assert.notEqual(ended(1), ended(2))
  assert.notEqual(ended(1), ended(1, 'c@example.net'))
  assert.notEqual(eventId('delivered', 'Q1', 1, 'b'), eventId('bounced', 'Q1', 1, 'b'))
})

test('dsn: one event per reported recipient, with the action and the DSN queue id', () => {
  const original = item({ attempts: 2 })
  const events = dsnEvents(
    {
      item: original,
      action: 'failed',
      recipients: ['b@example.net'],
      messageId: '<m@x>',
      queued: [item({ id: 'D1' as QueueId })],
    },
    NOW,
  )
  assert.deepEqual(
    events.map((e) => [e.type, e.recipient, e.attempt, e.dsn, e.reply]),
    [['dsn', 'b@example.net', 3, { action: 'failed', queueId: 'D1' }, null]],
  )
  const again = dsnEvents(
    { item: item({ attempts: 5 }), action: 'failed', recipients: ['b@example.net'], messageId: null, queued: [] },
    NOW,
  )
  assert.equal(again[0]?.id, events[0]?.id)
  assert.equal(again[0]?.dsn?.queueId, '')
})
