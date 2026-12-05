import assert from 'node:assert/strict'
import diagnostics_channel from 'node:diagnostics_channel'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { definePlugin, metricsServiceRef, reject } from 'haraka'
import { Registry, renderSnapshot, subscribeMetrics } from '../src/metrics.ts'
import { collectProcessMetrics } from '../src/process-metrics.ts'
import { openSpoolBytes, Spool } from '../src/smtp/spool.ts'
import { Client, memoryQueue, start } from './support.ts'

const probe = definePlugin({
  name: 'probe',
  hooks: {
    ehlo: async (_ctx, host) => {
      await new Promise((r) => setImmediate(r))
      return host === 'bad.helo' ? reject(550, '5.7.1', 'bad helo') : undefined
    },
  },
})

const tick = () => new Promise((r) => setImmediate(r))

describe('metrics through the server', () => {
  it('counts sessions, hooks, decisions, message sizes and the queue', async () => {
    const queue = memoryQueue()
    const s = await start({ plugins: ['probe'] }, { plugins: [probe], queue })
    try {
      const c = await Client.connect(s.port)
      await c.read()
      assert.equal(await c.send('EHLO client.test').then((r) => r.split('\n')[0]?.slice(0, 3)), '250')
      assert.equal(await c.send('EHLO bad.helo'), '550 bad helo')
      assert.equal(await c.send('EHLO client.test').then((r) => r.split('\n')[0]?.slice(0, 3)), '250')
      assert.equal(await c.send('MAIL FROM:<a@b.test>'), '250 2.1.0 <a@b.test> OK')
      assert.equal(await c.send('RCPT TO:<x@example.com>'), '250 2.1.5 <x@example.com> OK')
      const message = 'Subject: t\r\n\r\nhello\r\n'
      assert.match(await c.send('DATA'), /^354 /)
      assert.match(await c.send(`${message}.`), /^250 /)
      await c.send('QUIT')
      await tick()
      const registry = s.server.services.find(metricsServiceRef) as Registry
      const text = await registry.render()
      assert.match(text, /haraka_sessions_total\{protocol="smtp"\} 1\n/)
      assert.match(text, /haraka_sessions_active\{protocol="smtp"\} 0\n/)
      assert.match(text, /haraka_session_duration_seconds_count\{protocol="smtp"\} 1\n/)
      assert.match(text, /haraka_hook_duration_seconds_count\{plugin="probe",hook="ehlo"\} 3\n/)
      assert.match(text, /haraka_decisions_total\{plugin="probe",hook="ehlo",reason="returned",code="550"\} 1\n/)
      assert.doesNotMatch(text, /plugin="probe",hook="ehlo",reason="returned",code=""/)
      assert.match(text, /haraka_message_size_bytes_count\{outcome="queued"\} 1\n/)
      assert.match(text, new RegExp(`haraka_message_size_bytes_sum\\{outcome="queued"\\} ${message.length}\n`))
      assert.match(text, /haraka_queue_depth\{class="local",state="ready"\} 1\n/)
      assert.match(text, /haraka_queue_bytes [1-9]\d*\n/)
      assert.match(text, /haraka_queue_oldest_queued_seconds [0-9.]+\n/)
      assert.match(text, /haraka_spool_bytes 0\n/)
      assert.match(text, /haraka_node_memory_rss_bytes [1-9]/)
    } finally {
      await s.stop()
    }
  })

  it('a spool pause is counted, and the open spool bytes follow the spool files', async () => {
    const registry = new Registry()
    const stop = subscribeMetrics(registry)
    try {
      diagnostics_channel.channel('haraka:spool:pause').publish({ session: 'S1' })
      const text = renderSnapshot(registry.snapshot())
      assert.match(text, /haraka_spool_pauses_total 1\n/)
    } finally {
      stop()
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-metrics-spool-'))
    try {
      const spool = new Spool(dir)
      spool.write(Buffer.alloc(5000))
      assert.equal(openSpoolBytes(), 5000)
      spool.write(Buffer.alloc(100))
      assert.equal(openSpoolBytes(), 5100)
      await spool.close()
      assert.equal(openSpoolBytes(), 0)
      await spool.close()
      assert.equal(openSpoolBytes(), 0)
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })

  it('process gauges: memory at once, event-loop lag and GC from the first scrape on', async () => {
    const registry = new Registry()
    const stop = collectProcessMetrics(registry)
    try {
      const first = renderSnapshot(await registry.collect())
      assert.match(first, /haraka_node_memory_heap_used_bytes [1-9]/)
      assert.match(first, /haraka_node_memory_external_bytes [0-9]/)
      assert.doesNotMatch(first, /haraka_node_event_loop_lag_seconds_count/)
      // enough short-lived objects for a collection or two while the observer runs
      const junk: unknown[][] = []
      for (let i = 0; i < 40; i++) {
        junk.push(Array.from({ length: 50_000 }, (_, j) => ({ i, j, s: `string ${j}` })))
        await tick()
      }
      assert.equal(junk.length, 40)
      await new Promise((r) => setTimeout(r, 1100))
      const second = renderSnapshot(await registry.collect())
      assert.match(second, /haraka_node_event_loop_lag_seconds_count \d+/)
      assert.match(second, /haraka_node_gc_runs_total\{kind="(minor|major|incremental)"\} [1-9]/)
      assert.match(second, /haraka_node_gc_pause_seconds_count\{kind="(minor|major|incremental)"\} [1-9]/)
    } finally {
      stop()
    }
  })

  it('unsubscribing detaches the channels and the collectors', async () => {
    const registry = new Registry()
    const stop = subscribeMetrics(registry, { queue: async () => null })
    diagnostics_channel.channel('haraka:session:start').publish({ session: 'S1', protocol: 'smtp' })
    await registry.collect()
    stop()
    diagnostics_channel.channel('haraka:session:start').publish({ session: 'S2', protocol: 'smtp' })
    diagnostics_channel.channel('haraka:spool:pause').publish({ session: 'S2' })
    const text = renderSnapshot(await registry.collect())
    assert.match(text, /haraka_sessions_total\{protocol="smtp"\} 1\n/)
    assert.match(text, /haraka_spool_pauses_total 0\n/)
  })
})
