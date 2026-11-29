import type { HarakaService, ServiceContext } from 'haraka'
import { dnsServiceRef } from 'haraka'
import { Zone } from './zone.ts'

/** Test-only controls on `/__test` (Playwright and the dev server): publish and clear records in the test zone. */
export function service(ctx: ServiceContext): HarakaService {
  const zone = ctx.services.get(dnsServiceRef)
  if (!(zone instanceof Zone)) throw new Error('test hooks need the test zone as dnsServiceRef')
  const handle = async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname
    if (request.method === 'POST' && path === '/__test/dns') {
      const { records } = (await request.json()) as { records: { name: string; type: string; value: string }[] }
      for (const r of records) zone.publish(r.name, r.type, r.value)
      return Response.json({ published: records.length })
    }
    if (request.method === 'DELETE' && path === '/__test/dns') {
      zone.clear()
      return new Response(null, { status: 204 })
    }
    return new Response('not found', { status: 404 })
  }
  return { name: 'test-hooks', http: [{ prefix: '/__test', auth: 'none', handle }] }
}
