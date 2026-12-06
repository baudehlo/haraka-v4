import assert from 'node:assert/strict'
import diagnostics_channel from 'node:diagnostics_channel'
import { afterEach, describe, it } from 'node:test'
import { harness, type harness as HarnessType } from './support.ts'
import { traceIdOf } from '../src/tracing.ts'

type Harness = ReturnType<typeof HarnessType>
type Finished = ReturnType<Harness['spans']>[number]
const cast = (s: Finished | undefined): Finished => s as Finished
const SESSION = 'A6E7B8C9-1234-4ABC-9DEF-0123456789AB'
const SESSION_HEX = 'a6e7b8c912344abc9def0123456789ab'

let h: Harness
afterEach(async () => {
  await h?.close()
})

const publish = (name: string, message: unknown) => diagnostics_channel.channel(name).publish(message)

describe('spans from the diagnostics channels', () => {
  it('a session is the root span under its trace id; transactions, hooks, commands and decisions hang below it', async () => {
    h = harness()
    publish('haraka:session:start', { session: SESSION, protocol: 'smtp', traceId: SESSION_HEX })
    publish('haraka:transaction:start', { session: SESSION, txn: `${SESSION}.1` })
    publish('haraka:auth', { session: SESSION, protocol: 'smtp', mechanism: 'PLAIN', result: 'ok' })
    publish('haraka:hook', {
      hook: 'mail',
      plugin: 'spf',
      durationMs: 5,
      async: true,
      session: SESSION,
      txn: `${SESSION}.1`,
    })
    publish('haraka:check', {
      plugin: 'spf',
      hook: 'mail',
      findings: { mfrom: 'pass', domain: 'example.com' },
      session: SESSION,
      txn: `${SESSION}.1`,
    })
    publish('haraka:decision', {
      decidedBy: { plugin: 'spf', hook: 'mail', kind: 'check', reason: 'policy', rule: 'mfrom=fail' },
      reply: { code: 550, lines: ['SPF failed'] },
      session: SESSION,
      txn: `${SESSION}.1`,
    })
    publish('haraka:transaction:end', { txn: `${SESSION}.1`, outcome: 'rejected' })
    publish('haraka:session:end', { session: SESSION, protocol: 'smtp', durationMs: 1200 })
    const spans = h.spans()
    assert.deepEqual(
      spans.map((s) => [s.name, s.traceId === SESSION_HEX, s.status]),
      [
        ['mail', true, 0],
        ['transaction', true, 0],
        ['smtp session', true, 0],
      ],
    )
    const hook = cast(spans[0])
    const txn = cast(spans[1])
    const session = cast(spans[2])
    assert.equal(hook.parentSpanId, txn.spanId)
    assert.equal(txn.parentSpanId, session.spanId)
    assert.equal(hook.attributes['haraka.plugin'], 'spf')
    assert.equal(txn.attributes['haraka.txn.outcome'], 'rejected')
    assert.equal(session.attributes['haraka.server'], 'mx.test')
    assert.equal(session.attributes['network.protocol.name'], 'smtp')
    assert.deepEqual(session.events, [
      {
        name: 'auth',
        attributes: { 'network.protocol.name': 'smtp', 'haraka.auth.mechanism': 'PLAIN', 'haraka.auth.result': 'ok' },
      },
    ])
    assert.deepEqual(txn.events, [
      {
        name: 'check',
        attributes: {
          'haraka.plugin': 'spf',
          'haraka.hook.name': 'mail',
          'haraka.finding.mfrom': 'pass',
          'haraka.finding.domain': 'example.com',
        },
      },
      {
        name: 'decision',
        attributes: {
          'haraka.plugin': 'spf',
          'haraka.hook.name': 'mail',
          'haraka.decision.reason': 'policy',
          'haraka.reply.code': 550,
          'haraka.reply': 'SPF failed',
        },
      },
    ])
  })

  it('a queued message keeps its trace: the delivery span continues the transaction, the next attempt too', async () => {
    h = harness()
    publish('haraka:session:start', { session: SESSION, protocol: 'smtp', traceId: SESSION_HEX })
    publish('haraka:transaction:start', { session: SESSION, txn: `${SESSION}.1` })
    publish('haraka:transaction:end', { txn: `${SESSION}.1`, outcome: 'queued' })
    publish('haraka:session:end', { session: SESSION, protocol: 'smtp', durationMs: 10 })
    publish('haraka:delivery:start', {
      queue: `${SESSION}.1.1`,
      attempt: 1,
      destination: { class: 'remote', domain: 'gmail.com', transport: 'smtp', relay: null },
      traceId: SESSION_HEX,
      txn: `${SESSION}.1`,
    })
    publish('haraka:delivery:end', {
      queue: `${SESSION}.1.1`,
      attempt: 1,
      traceId: SESSION_HEX,
      provider: 'google',
      durationMs: 1500,
      queuedMs: 2000,
      results: { delivered: 1, bounced: 0, deferred: 0, delayed: 0 },
    })
    // another process delivered this one: the transaction span is unknown, the trace id still joins it
    publish('haraka:delivery:start', { queue: 'Q2', traceId: SESSION_HEX, txn: `${SESSION}.2` })
    publish('haraka:delivery:end', {
      queue: 'Q2',
      traceId: SESSION_HEX,
      provider: 'other',
      durationMs: 500,
      queuedMs: 90000,
      results: { delivered: 0, bounced: 1, deferred: 0, delayed: 0 },
    })
    const spans = h.spans()
    assert.ok(spans.every((s) => s.traceId === SESSION_HEX))
    const delivery = cast(spans.find((s) => s.name === 'delivery attempt'))
    const txn = cast(spans.find((s) => s.name === 'transaction'))
    assert.equal(delivery.parentSpanId, txn.spanId)
    assert.equal(delivery.attributes['haraka.destination.provider'], 'google')
    assert.equal(delivery.attributes['haraka.recipients.delivered'], 1)
    assert.equal(delivery.attributes['haraka.delivery.attempt'], 1)
    const later = cast(spans.find((s) => s.name === 'local delivery'))
    assert.equal(later.status, 2)
    assert.notEqual(later.parentSpanId, txn.spanId)
    assert.notEqual(later.parentSpanId, '')
  })

  it('line protocols without a trace id get one from their session id; commands are spans under the session', async () => {
    h = harness()
    assert.equal(traceIdOf('MS1'), traceIdOf('MS1'))
    assert.match(traceIdOf('dav-0123456789ab'), /^[0-9a-f]{32}$/)
    publish('haraka:session:start', { session: 'MS1', protocol: 'managesieve' })
    publish('haraka:command', {
      protocol: 'managesieve',
      command: 'NOOP',
      status: 'ok',
      durationMs: 2,
      session: 'MS1',
      txn: null,
    })
    publish('haraka:session:end', { session: 'MS1', protocol: 'managesieve', durationMs: 20 })
    const command = cast(h.spans()[0])
    const session = cast(h.spans()[1])
    assert.equal(session.name, 'managesieve session')
    assert.equal(command.parentSpanId, session.spanId)
    assert.equal(session.traceId, traceIdOf('MS1'))
    assert.equal(command.attributes['haraka.command.status'], 'ok')
  })

  it('a session end without a start, a plugin crash, and a stop end what is open', async () => {
    h = harness()
    publish('haraka:session:end', { session: 'GONE', protocol: 'imap', durationMs: 5 })
    publish('haraka:session:start', { session: 'S9', protocol: 'imap' })
    publish('haraka:transaction:start', { session: 'S9', txn: 'S9.1' })
    publish('haraka:plugin:error', {
      hook: 'data_post',
      plugin: 'clamav',
      error: new Error('socket closed'),
      session: 'S9',
      txn: 'S9.1',
    })
    publish('haraka:delivery:start', { queue: 'Q9', traceId: 'f'.repeat(32), txn: null })
    const open = h.spans()
    assert.deepEqual(
      open.map((s) => s.name),
      ['session'],
    )
    h.stop()
    assert.deepEqual(
      h.spans().map((s) => [s.name, s.status]),
      [
        ['session', 0],
        ['imap session', 0],
        ['transaction', 0],
        ['local delivery', 0],
      ],
    )
    const txn = cast(h.spans().find((s) => s.name === 'transaction'))
    assert.deepEqual(txn.events, [
      {
        name: 'plugin error',
        attributes: {
          'haraka.plugin': 'clamav',
          'haraka.hook.name': 'data_post',
          'exception.message': 'socket closed',
        },
      },
    ])
    // after the stop nothing is recorded any more
    publish('haraka:session:start', { session: 'S10', protocol: 'imap' })
    await new Promise((r) => setImmediate(r))
    assert.equal(h.spans().length, 4)
  })
})
