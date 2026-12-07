import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adminLink, isAdmin } from '../src/admin-link.ts'

test('operators and tenant admins are admins; other users are not', () => {
  assert.equal(isAdmin(['operator']), true)
  assert.equal(isAdmin(['tenant-admin']), true)
  assert.equal(isAdmin(['user', 'operator']), true)
  assert.equal(isAdmin([]), false)
  assert.equal(isAdmin(['user', 'Operator']), false)
  assert.equal(isAdmin(undefined), false)
})

/** The server's answers by URL; anything else is a 404. */
const server =
  (answers: Record<string, unknown>) =>
  async (url: string): Promise<Response> =>
    url in answers ? Response.json(answers[url]) : new Response('not found', { status: 404 })

test('the link needs the admin UI to answer and the session to hold an admin role', async () => {
  const installed = { '/admin/config.json': { title: 'Admin', authUrl: '/auth', apiUrl: '/api/v1/' } }
  const operator = server({ ...installed, '/api/v1/me': { roles: ['operator'] } })
  assert.equal(await adminLink('/admin/', operator), '/admin/')
  assert.equal(await adminLink('/admin', operator), '/admin')
  const bare = server({ '/admin/config.json': { apiUrl: '/api/v1' }, '/api/v1/me': { roles: ['tenant-admin'] } })
  assert.equal(await adminLink('/admin/', bare), '/admin/')
  assert.equal(await adminLink('/admin/', server({ ...installed, '/api/v1/me': { roles: [] } })), null)
  // signed out (401), not installed (404), turned off, unreachable
  assert.equal(await adminLink('/admin/', server(installed)), null)
  assert.equal(await adminLink('/admin/', server({ '/api/v1/me': { roles: ['operator'] } })), null)
  assert.equal(await adminLink('', operator), null)
  assert.equal(await adminLink('/admin/', server({ '/admin/config.json': {} })), null)
  assert.equal(
    await adminLink('/admin/', async () => {
      throw new TypeError('Failed to fetch')
    }),
    null,
  )
})
