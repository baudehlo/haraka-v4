import fs from 'node:fs/promises'
import path from 'node:path'
import { type QueueRef, sql } from './db.ts'

/** The invariants of a queue schema: `bodies.refs` against the items, a blob for every body. Returns failures. */
export async function checkQueuePg(ref: QueueRef): Promise<string[]> {
  const failures: string[] = []
  const refs = await sql(
    ref,
    `SELECT b.id, b.refs, count(i.id) AS n FROM bodies b LEFT JOIN items i ON i.body = b.id
     GROUP BY b.id, b.refs HAVING b.refs != count(i.id)`,
  )
  for (const row of refs) failures.push(`body refs drifted: ${JSON.stringify(row)}`)
  const unowned = await sql(ref, 'SELECT DISTINCT body FROM items WHERE body NOT IN (SELECT id FROM bodies)')
  for (const row of unowned) failures.push(`item body without a bodies row: ${JSON.stringify(row)}`)
  for (const { id } of await sql<{ id: string }>(ref, 'SELECT id FROM bodies')) {
    const file = path.join(ref.dir, 'bodies', id.slice(0, 2), id)
    if (!(await fs.stat(file).catch(() => null))) failures.push(`body blob ${id} missing`)
  }
  return failures
}
