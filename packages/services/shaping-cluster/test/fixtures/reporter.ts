import type { ShapingEvent } from '@haraka/outbound'
import { createPostgresShapingBackend } from '../../src/index.ts'

/** `node reporter.ts <url> <schema> <event>`: another host, reporting `threshold` matches of one event. */
async function main(url: string, schema: string, text: string): Promise<void> {
  const e = JSON.parse(text) as ShapingEvent
  const b = createPostgresShapingBackend({ url, schema })
  await b.ready
  for (let i = 0; i < e.threshold; i++) b.report(e)
  b.close()
  await b.ended
}

if (import.meta.main) await main(process.argv[2] as string, process.argv[3] as string, process.argv[4] as string)
