import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { schema } from '@haraka/config'
import { DAV_COMPLIANCE, davConfigShape, wellKnownMounts } from '@haraka/dav'

describe('wellKnownMounts', () => {
  it('redirects both bootstrap paths to /dav/ (RFC 6764 §5)', async () => {
    const mounts = wellKnownMounts()
    assert.deepEqual(
      mounts.map((m) => [m.prefix, m.auth]),
      [
        ['/.well-known/caldav', 'none'],
        ['/.well-known/carddav', 'none'],
      ],
    )
    for (const m of mounts) {
      const res = await m.handle(new Request(`http://h${m.prefix}`, { method: 'PROPFIND' }), undefined)
      assert.equal(res.status, 301)
      assert.equal(res.headers.get('location'), '/dav/')
    }
  })

  it('takes another target', async () => {
    const [m] = wellKnownMounts('https://dav.example.com/dav/')
    assert.ok(m)
    const res = await m.handle(new Request('http://h/.well-known/caldav'), undefined)
    assert.equal(res.headers.get('location'), 'https://dav.example.com/dav/')
  })
})

describe('dav.ini', () => {
  it('validates empty, with the documented defaults', () => {
    const r = schema(davConfigShape)['~standard'].validate({})
    assert.ok(!('issues' in r && r.issues), JSON.stringify(r))
    assert.ok('value' in r)
    assert.equal(r.value.scheduling.inbound, 'updates')
    assert.equal(r.value.limits.max_resource_size, 10 * 1024 * 1024)
  })
})

describe('DAV header', () => {
  it('announces CalDAV, CardDAV, scheduling and no locking', () => {
    const classes = DAV_COMPLIANCE.split(', ')
    for (const c of ['1', '3', 'access-control', 'calendar-access', 'addressbook', 'calendar-auto-schedule'])
      assert.ok(classes.includes(c), c)
    assert.ok(!classes.includes('2'))
  })
})
