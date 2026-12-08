import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { after, test } from 'node:test'
import { createLogger } from '@haraka/core'
import type { ShapingEvent, ShapingOverride } from '@haraka/outbound'
import { waitFor } from '@haraka/testing'
import pg from 'pg'
import { dropSchema, freshSchema, lazyPostgres } from '../../../../conformance/store/postgres.ts'
import { createPostgresShapingBackend, type PostgresShapingBackend, type PostgresShapingOptions } from '../src/index.ts'

const db = lazyPostgres()
after(() => db.stop())

const event = (o: Partial<ShapingEvent> = {}): ShapingEvent => ({
  rule: 'site:google/0',
  action: 'throttle',
  source: 'ip1',
  site: 'google',
  threshold: 3,
  windowMs: 60_000,
  durationMs: 600_000,
  set: { maxConnections: 1 },
  text: '421 4.7.28 slow down',
  ...o,
})

async function withBackends(
  n: number,
  fn: (b: PostgresShapingBackend[], o: { url: string; schema: string; clock: { t: number } }) => Promise<void>,
  opts: Partial<PostgresShapingOptions> = {},
): Promise<void> {
  const url = await db.url()
  const schema = freshSchema()
  const clock = { t: Date.now() }
  const backends = Array.from({ length: n }, () =>
    createPostgresShapingBackend({ url, schema, pollMs: 30, now: () => clock.t, ...opts }),
  )
  try {
    for (const b of backends) await b.ready
    await fn(backends, { url, schema, clock })
  } finally {
    for (const b of backends) b.close()
    await Promise.all(backends.map((b) => b.ended))
    await dropSchema(url, schema)
  }
}

const sites = (o: readonly ShapingOverride[]) => o.map((x) => [x.site, x.source, x.triggers])

test('matches from two hosts count together; every host gets the override', async () =>
  withBackends(2, async ([a, b]) => {
    const seen: (readonly ShapingOverride[])[] = []
    ;(b as PostgresShapingBackend).subscribe((o) => seen.push(o))
    a?.report(event())
    a?.report(event())
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(b?.overrides(), [])
    b?.report(event())
    await waitFor(() => (a?.overrides().length ? true : undefined), 'host a holds the override')
    await waitFor(() => (seen.length ? true : undefined), 'host b is told')
    assert.deepEqual(sites(a?.overrides() ?? []), [['google', 'ip1', 1]])
    assert.deepEqual(sites(seen.at(-1) ?? []), [['google', 'ip1', 1]])
  }))

test('a repeat escalates; an ended override is dropped, and forgotten after one more duration', async () =>
  withBackends(1, async ([a], { url, schema, clock }) => {
    const b = a as PostgresShapingBackend
    const lists: (readonly ShapingOverride[])[] = []
    const off = b.subscribe((o) => lists.push(o))
    const once = event({ threshold: 1, durationMs: 1000, action: 'suspend_site' })
    b.report(once)
    await waitFor(() => (b.overrides().length ? true : undefined), 'the first override')
    assert.deepEqual(sites(b.overrides()), [['google', null, 1]])
    b.report(once)
    await waitFor(() => (b.overrides()[0]?.triggers === 2 ? true : undefined), 'the escalated override')
    const o = b.overrides()[0] as ShapingOverride
    assert.equal(o.expiresAt - o.createdAt, 2000)
    clock.t += 2001
    assert.deepEqual(b.overrides(), [])
    await waitFor(() => (lists.at(-1)?.length === 0 ? true : undefined), 'subscribers see it end')
    clock.t += 2000
    const client = new pg.Client({ connectionString: url })
    await client.connect()
    try {
      await waitFor(async () => {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${schema}.overrides`)
        return rows[0].n === 0 ? true : undefined
      }, 'the forgotten override is deleted')
    } finally {
      await client.end()
    }
    off()
  }))

const manualOf = async () => {
  const { manualOverride, parseOverrideRequest } = await import('@haraka/outbound')
  return manualOverride(
    parseOverrideRequest({ action: 'suspend_source', source: 'ip1', reason: 'SBL', duration: '1h' }),
    Date.now(),
  )
}

test("an operator's override reaches every host, and clearing it ends it everywhere", async () =>
  withBackends(2, async ([a, b], { clock }) => {
    const o = { ...(await manualOf()), createdAt: clock.t, expiresAt: clock.t + 3_600_000 }
    await a?.set(o)
    assert.deepEqual(a?.overrides(), [o], 'the host that made it shows it at once')
    await waitFor(() => (b?.overrides().length ? true : undefined), 'host b holds it')
    assert.equal(await b?.clear(o.id), true)
    assert.equal(await b?.clear(o.id), false)
    await waitFor(() => (a?.overrides().length === 0 ? true : undefined), 'host a lets it go')
  }))

test('matches outside the window do not count', async () =>
  withBackends(1, async ([a], { clock }) => {
    const b = a as PostgresShapingBackend
    const e = event({ threshold: 2, windowMs: 1000 })
    b.report(e)
    await new Promise((r) => setTimeout(r, 50))
    clock.t += 1001
    b.report(e)
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(b.overrides(), [])
    b.report(e)
    await waitFor(() => (b.overrides().length ? true : undefined), 'the override')
  }))

test('two processes share overrides', async () =>
  withBackends(1, async ([a], { url, schema }) => {
    const b = a as PostgresShapingBackend
    const child = spawn(
      process.execPath,
      [path.join(import.meta.dirname, 'fixtures', 'reporter.ts'), url, schema, JSON.stringify(event({ threshold: 2 }))],
      { stdio: 'inherit' },
    )
    const code = await new Promise((r) => child.once('exit', r))
    assert.equal(code, 0)
    await waitFor(() => (b.overrides().length ? true : undefined), 'the other process fired the rule')
    assert.deepEqual(sites(b.overrides()), [['google', 'ip1', 1]])
  }))

test('an unreachable database: ready rejects, reports are logged and dropped, nothing throws', async () => {
  const lines: string[] = []
  const log = createLogger(
    { sinks: [{ format: 'json', write: (r) => void lines.push(`${r.level} ${r.msg}`) }], level: 'debug' },
    { scope: 'boot' },
  )
  const b = createPostgresShapingBackend({ url: 'postgres://nobody@127.0.0.1:1/none', log })
  await assert.rejects(b.ready)
  b.report(event())
  await waitFor(() => (lines.some((l) => l.startsWith('warn shaping database')) ? true : undefined), 'the warning')
  assert.deepEqual(b.overrides(), [])
  const o = { ...(await manualOf()), id: 'x' }
  lines.length = 0
  await assert.rejects(b.set(o))
  await assert.rejects(b.clear('x'))
  assert.equal(
    lines.filter((l) => l.startsWith('warn shaping database')).length,
    2,
    'an operator change that failed is logged',
  )
  b.close()
  b.close()
  b.report(event())
  await b.ended
  assert.throws(() => createPostgresShapingBackend({ url: 'x', schema: 'Bad' }), /schema name/)
})

test('connections the server drops are replaced', async () =>
  withBackends(1, async ([a], { url }) => {
    const b = a as PostgresShapingBackend
    const client = new pg.Client({ connectionString: url })
    await client.connect()
    try {
      await client.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()
           AND application_name = ''`,
      )
    } finally {
      await client.end()
    }
    b.report(event({ threshold: 1 }))
    await waitFor(() => (b.overrides().length ? true : undefined), 'the override after reconnecting')
  }))

test('a report the database refuses is logged and rolled back', async () => {
  const lines: string[] = []
  const log = createLogger(
    { sinks: [{ format: 'json', write: (r) => void lines.push(`${r.level} ${r.msg}`) }], level: 'debug' },
    { scope: 'boot' },
  )
  await withBackends(
    1,
    async ([a], { url, schema }) => {
      const client = new pg.Client({ connectionString: url })
      await client.connect()
      try {
        await client.query(`ALTER TABLE ${schema}.hits ADD CONSTRAINT recent CHECK (at < 0)`)
      } finally {
        await client.end()
      }
      a?.report(event())
      await waitFor(
        () => (lines.some((l) => l.includes('violates check constraint')) ? true : undefined),
        'the warning',
      )
      assert.deepEqual(a?.overrides(), [])
    },
    { log },
  )
})

test('tables it could not make at start are made on a later poll', async () => {
  const url = await db.url()
  const schema = freshSchema()
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  // a view where the table goes: the index on it fails until the view is dropped
  await client.query(`CREATE SCHEMA ${schema}; CREATE VIEW ${schema}.hits AS SELECT 'k'::text AS key, 0::bigint AS at`)
  const b = createPostgresShapingBackend({ url, schema, pollMs: 20 })
  try {
    await assert.rejects(b.ready)
    await client.query(`DROP VIEW ${schema}.hits`)
    b.report(event({ threshold: 1 }))
    await waitFor(() => (b.overrides().length ? true : undefined), 'the override once the tables exist')
  } finally {
    b.close()
    await b.ended
    await client.end()
    await dropSchema(url, schema)
  }
})
