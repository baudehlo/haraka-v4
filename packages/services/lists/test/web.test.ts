import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { listsAdminHandler, listsPublicHandler } from '../src/web.ts'
import type { ListSettings } from '../src/settings.ts'
import { listMac } from '../src/tokens.ts'
import { LIST, setup } from './support.ts'

const signal = new AbortController().signal
const closers: (() => Promise<void>)[] = []
after(async () => {
  for (const c of closers) await c()
})

async function web(settings = {}) {
  const s = await setup(settings)
  closers.push(s.close)
  const pub = listsPublicHandler({ engine: s.engine, store: s.store, directory: s.directory })
  const admin = listsAdminHandler({ engine: s.engine, store: s.store, directory: s.directory })
  const call = (handler: typeof pub, method: string, path: string, body?: string | FormData, type?: string) =>
    handler(
      new Request(`https://mail.example.com${path}`, {
        method,
        ...(body !== undefined && { body, headers: { 'content-type': type ?? 'application/json' } }),
      }),
      signal,
    )
  return {
    ...s,
    pub: (m: string, p: string, b?: string | FormData, t?: string) => call(pub, m, p, b, t),
    admin: (m: string, p: string, b?: unknown) => call(admin, m, p, b === undefined ? undefined : JSON.stringify(b)),
  }
}

describe('lists public pages', () => {
  it('RFC 8058 one-click: a POST unsubscribes, a GET only asks', async () => {
    const s = await web()
    const t = listMac('test-secret', 'unsubscribe', LIST.id, 'bob@remote.test')
    const path = `/lists/unsubscribe?l=${LIST.id}&a=bob%40remote.test&t=${t}`
    const get = await s.pub('GET', path)
    assert.equal(get.status, 200)
    assert.equal(get.headers.get('cache-control'), 'no-store')
    assert.match(await get.text(), /<form method="post"/)
    assert.deepEqual(await s.store.subscribers(LIST.id), [])
    const post = await s.pub('POST', path, 'List-Unsubscribe=One-Click', 'application/x-www-form-urlencoded')
    assert.equal(post.status, 200)
    assert.deepEqual(
      (await s.store.subscribers(LIST.id)).map((r) => r.status),
      ['unsubscribed'],
    )
    const multipart = new FormData()
    multipart.set('List-Unsubscribe', 'One-Click')
    assert.equal((await s.pub('POST', path.replace(t, '0'.repeat(20)), multipart, undefined)).status, 400)
    assert.equal((await s.pub('POST', path, 'x', 'text/plain')).status, 200)
  })

  it('confirms by link with a POST, and the subscribe form never tells who is subscribed', async () => {
    const s = await web()
    const form = await s.pub('GET', '/lists/subscribe?l=team%40example.com')
    assert.match(await form.text(), /name="email"/)
    const ask = (email: string, l = 'team@example.com') =>
      s.pub(
        'POST',
        '/lists/subscribe',
        new URLSearchParams({ l, email }).toString(),
        'application/x-www-form-urlencoded',
      )
    assert.equal((await ask('nope')).status, 400)
    const a = await (await ask('new@else.test')).text()
    const b = await (await ask('alice@example.com')).text()
    const c = await (await ask('x@else.test', 'nolist@example.com')).text()
    for (const t of [a, b, c]) assert.match(t, /If .* can subscribe, a confirmation request is on its way/)
    assert.equal(s.sent.length, 1)
    const token = /confirm\?t=([0-9a-f]{32})/.exec(s.text(s.sent[0] as never))?.[1] as string
    assert.equal((await s.pub('GET', `/lists/confirm?t=${token}`)).status, 200)
    assert.deepEqual(await s.store.subscribers(LIST.id), [])
    assert.equal((await s.pub('POST', '/lists/confirm?t=nottoken')).status, 400)
    assert.equal((await s.pub('POST', `/lists/confirm?t=${token}`)).status, 200)
    assert.deepEqual(
      (await s.store.subscribers(LIST.id)).map((r) => [r.address, r.status]),
      [['new@else.test', 'active']],
    )
    assert.equal((await s.pub('POST', `/lists/confirm?t=${token}`)).status, 400)
    assert.equal((await s.pub('DELETE', '/lists/confirm')).status, 405)
    assert.equal((await s.pub('GET', '/lists/other')).status, 404)
  })
})

describe('lists admin API', () => {
  it('lists, reads, updates and deletes a mailing list', async () => {
    const s = await web()
    const all = (await (await s.admin('GET', '/api/v1/lists')).json()) as { items: { address: string; held: number }[] }
    assert.deepEqual(
      all.items.map((i) => [i.address, i.held]),
      [['team@example.com', 0]],
    )
    assert.equal((await s.admin('POST', '/api/v1/lists')).status, 405)
    const one = (await (await s.admin('GET', `/api/v1/lists/${LIST.id}`)).json()) as { members: string[] }
    assert.deepEqual(one.members, ['alice@example.com', 'bob@remote.test'])
    const put = await s.admin('PUT', `/api/v1/lists/${LIST.id}`, { subjectPrefix: '[t]' })
    assert.equal(((await put.json()) as { subjectPrefix: string }).subjectPrefix, '[t]')
    assert.equal((await s.admin('PUT', `/api/v1/lists/${LIST.id}`, { subjectPrefix: 'a\r\nb' })).status, 400)
    const bad = await s.admin('PUT', `/api/v1/lists/${LIST.id}`)
    assert.equal(bad.status, 400)
    assert.equal((await s.admin('GET', '/api/v1/lists/p-none')).status, 404)
    assert.equal((await s.admin('PATCH', `/api/v1/lists/${LIST.id}`)).status, 405)
    assert.equal((await s.admin('DELETE', `/api/v1/lists/${LIST.id}`)).status, 204)
    assert.equal((await s.admin('GET', `/api/v1/lists/${LIST.id}`)).status, 404)
    assert.equal((await s.admin('DELETE', `/api/v1/lists/${LIST.id}`)).status, 404)
    assert.equal((await s.admin('GET', `/api/v1/lists/${LIST.id}/held`)).status, 404)
    // a list principal becomes a mailing list with its first PUT
    assert.equal((await s.admin('PUT', `/api/v1/lists/${LIST.id}`, {})).status, 200)
  })

  it('manages subscribers and decides held posts', async () => {
    const s = await web()
    const sub = `/api/v1/lists/${LIST.id}/subscribers/New%40Else.test`
    assert.equal((await s.admin('PUT', sub, {})).status, 204)
    assert.equal((await s.admin('PUT', sub, { status: 'gone' })).status, 400)
    assert.equal((await s.admin('PUT', `/api/v1/lists/${LIST.id}/subscribers/bad`, {})).status, 400)
    assert.equal((await s.admin('POST', sub)).status, 405)
    assert.equal((await s.admin('DELETE', sub)).status, 204)
    assert.equal((await s.admin('DELETE', sub)).status, 404)
    await s.deliver('From: eve@else.test\r\n\r\nx\r\n', null, 'eve@else.test')
    await s.deliver('From: eve@else.test\r\n\r\ny\r\n', null, 'eve@else.test')
    const [a, b] = await s.store.held(LIST.id)
    assert.equal((await s.admin('POST', `/api/v1/lists/${LIST.id}/held/${a?.id}/approve`)).status, 204)
    assert.equal((await s.admin('POST', `/api/v1/lists/${LIST.id}/held/${a?.id}/approve`)).status, 404)
    assert.equal((await s.admin('POST', `/api/v1/lists/${LIST.id}/held/${b?.id}/reject`)).status, 204)
    assert.equal((await s.admin('GET', `/api/v1/lists/${LIST.id}/nothing`)).status, 404)
  })

  it('names a list gone from the directory by its id, and lets a directory failure through', async () => {
    const s = await web()
    await s.store.putSettings({ ...((await s.store.settings(LIST.id)) as ListSettings), list: 'p-gone' as never })
    const all = (await (await s.admin('GET', '/api/v1/lists')).json()) as { items: { name: string; address: null }[] }
    assert.deepEqual(
      all.items.map((i) => [i.name, i.address]).sort(),
      [
        ['Team', 'team@example.com'],
        ['p-gone', null],
      ].sort(),
    )
    s.directory.principal = async () => {
      throw new Error('directory down')
    }
    await assert.rejects(s.admin('GET', `/api/v1/lists/${LIST.id}`), /directory down/)
  })
})
