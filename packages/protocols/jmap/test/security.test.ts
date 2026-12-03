import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { evaluatePointer } from '../src/dispatch.ts'
import { MethodError, SetError } from '../src/errors.ts'
import { applyPatch } from '../src/standard.ts'
import { ALICE, type Harness, harness, type Json, USING } from './support.ts'

const A = ALICE.accountId

function deepFilter(depth: number, leaf: Record<string, unknown>): Record<string, unknown> {
  let f: Record<string, unknown> = leaf
  for (let i = 0; i < depth; i++) f = { operator: 'AND', conditions: [f] }
  return f
}

describe('JMAP security hardening', () => {
  let h: Harness

  before(async () => {
    h = await harness({ server: { maxPingSeconds: 1 } })
  })

  after(async () => {
    await h.close()
  })

  it('bounds EventSource ping interval floor (no sub-second timer flood) and caps concurrent streams per user', async () => {
    // Fractional ping < 1 s must not fire tight sub-second timers
    const res = await h.fetch('/jmap/eventsource?types=*&closeafter=no&ping=0.001')
    assert.equal(res.status, 200)
    const reader = (res.body as ReadableStream<Uint8Array>).getReader()
    const chunks: string[] = []
    const dec = new TextDecoder()
    const first = await reader.read()
    if (first.value) chunks.push(dec.decode(first.value))
    // Wait 120 ms; with ping=0.001 unguarded this would emit ~100 ping events
    const next = await Promise.race([
      reader.read().then((r) => (r.value ? dec.decode(r.value) : '')),
      new Promise<string>((r) => setTimeout(() => r(''), 120)),
    ])
    await reader.cancel()
    assert.doesNotMatch(chunks.join('') + next, /event: ping/, 'fractional ping must not emit sub-second pings')

    // Open up to the per-user EventSource limit; excess streams must be rejected with 429
    const open: ReadableStreamDefaultReader<Uint8Array>[] = []
    let limitedStatus = 0
    try {
      for (let i = 0; i < 40; i++) {
        const r = await h.fetch('/jmap/eventsource?types=Email&closeafter=no&ping=0')
        if (r.status === 429) {
          limitedStatus = r.status
          break
        }
        assert.equal(r.status, 200)
        const rd = (r.body as ReadableStream<Uint8Array>).getReader()
        await rd.read()
        open.push(rd)
      }
      assert.equal(limitedStatus, 429, 'per-user EventSource stream cap must reject excess streams with 429')
    } finally {
      await Promise.all(open.map((rd) => rd.cancel().catch(() => undefined)))
    }
  })

  it('returns 400 (not 500) on malformed percent-encoding in upload and download paths', async () => {
    const up = await h.fetch('/jmap/upload/%E0%A4%A/', { method: 'POST', body: 'hi' })
    assert.equal(up.status, 400)
    const dl = await h.fetch('/jmap/download/%E0%A4%A/blob/name')
    assert.equal(dl.status, 400)
  })

  it('rejects deeply nested filters at the shared filter choke point (Email/query, Principal/query)', async () => {
    const deep = deepFilter(40, { text: 'hello' })
    const res = (await h.call([['Email/query', { accountId: A, filter: deep }, 'q']], { using: USING })) as Json[]
    assert.equal(res[0][0], 'error')
    assert.equal(res[0][1].type, 'unsupportedFilter')
  })

  it('bounds Blob/upload data source count and rejects huge ResultReference wildcard fan-out', async () => {
    // ResultReference wildcard fan-out cap
    const big = { a: Array.from({ length: 100 }, () => Array.from({ length: 200 }, () => 'x')) }
    assert.throws(
      () => evaluatePointer(big, '/a/*/*'),
      (e: unknown) => e instanceof MethodError && e.type === 'invalidResultReference',
    )

    // Blob/upload with excessive data array elements
    const data = Array.from({ length: 2000 }, () => ({ 'data:asText': 'a' }))
    const res = (await h.call([['Blob/upload', { accountId: A, create: { b1: { data } } }, 'u']], {
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:blob'],
    })) as Json[]
    const notCreated = res[0][1].notCreated
    assert.ok(notCreated?.b1, 'Blob/upload must reject excessive data source lists')
  })

  it('rejects prototype-pollution paths in JMAP PatchObject applyPatch', () => {
    for (const key of ['__proto__/polluted', 'keywords/__proto__', 'a/constructor/prototype', 'prototype']) {
      assert.throws(
        () => applyPatch({ keywords: {}, a: {} }, { [key]: true }),
        (e: unknown) => e instanceof SetError && e.type === 'invalidPatch',
        key,
      )
    }
    assert.equal(({} as Record<string, unknown>).polluted, undefined)
  })
})
