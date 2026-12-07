import type { HarakaService, ServiceContext } from 'haraka'
import { clockServiceRef, dnsServiceRef } from 'haraka'
import type { FakeZone } from '../../../../../conformance/admin/dns/route53.ts'
import { TestClock } from './clock.ts'
import { fakeRoute53Ref } from './server.ts'
import { Zone } from './zone.ts'

/**
 * Test-only controls on `/__test` (Playwright and the dev server): publish and clear records in the test zone; add a
 * hosted zone to the fake Route 53; stop and restart the server's clock.
 */
export function service(ctx: ServiceContext): HarakaService {
  const zone = ctx.services.get(dnsServiceRef)
  if (!(zone instanceof Zone)) throw new Error('test hooks need the test zone as dnsServiceRef')
  const clock = ctx.services.get(clockServiceRef)
  if (!(clock instanceof TestClock)) throw new Error('test hooks need a TestClock as clockServiceRef')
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
    if (request.method === 'POST' && path === '/__test/route53') {
      ctx.services.get(fakeRoute53Ref).zones.push((await request.json()) as FakeZone)
      return new Response(null, { status: 204 })
    }
    if (request.method === 'POST' && path === '/__test/clock') {
      const { at } = (await request.json()) as { at: number }
      clock.freeze(at)
      return new Response(null, { status: 204 })
    }
    if (request.method === 'DELETE' && path === '/__test/clock') {
      clock.run()
      return new Response(null, { status: 204 })
    }
    return new Response('not found', { status: 404 })
  }
  return { name: 'test-hooks', http: [{ prefix: '/__test', auth: 'none', handle }] }
}
