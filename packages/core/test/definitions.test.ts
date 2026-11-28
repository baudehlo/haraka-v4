import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  AbortError,
  createExtensionPoint,
  createServiceRef,
  defineCheck,
  defineNote,
  definePlugin,
  definePolicy,
  HarakaError,
  PluginError,
} from '@haraka/core'

describe('definition helpers', () => {
  it('tag plugins, checks and policies with their kind', () => {
    assert.equal(definePlugin({ name: 'p' }).kind, 'plugin')
    assert.equal(defineCheck({ name: 'c', phase: 'mail', needs: [], run: () => ({}) }).kind, 'check')
    assert.equal(definePolicy({ name: 'pol', phases: ['data'], decide: () => undefined }).kind, 'policy')
  })

  it('defineNote keeps init only when given', () => {
    assert.deepEqual(defineNote('seen', 'transaction'), { name: 'seen', scope: 'transaction' })
    const init = () => 0
    assert.equal(defineNote('count', 'session', init).init, init)
  })

  it('service refs default to root scope; extension points carry their id', () => {
    assert.deepEqual(createServiceRef('x.dns'), { id: 'x.dns', scope: 'root' })
    assert.deepEqual(createServiceRef('x.log', 'plugin'), { id: 'x.log', scope: 'plugin' })
    assert.deepEqual(createExtensionPoint('x.backends'), { id: 'x.backends' })
  })
})

describe('errors', () => {
  it('HarakaError keeps code, cause and the temporary flag', () => {
    const cause = new Error('io')
    const err = new HarakaError('STORE_BUSY', 'busy', { cause, temporary: true })
    assert.equal(err.name, 'HarakaError')
    assert.equal(err.code, 'STORE_BUSY')
    assert.equal(err.cause, cause)
    assert.equal(err.temporary, true)
    assert.equal(new HarakaError('X', 'x').temporary, false)
  })

  it('AbortError is always temporary', () => {
    const err = new AbortError('ABORT_DISCONNECT', 'client left')
    assert.equal(err.name, 'AbortError')
    assert.equal(err.temporary, true)
  })

  it('PluginError names the plugin, hook and failure', () => {
    const cause = new TypeError('boom')
    const err = new PluginError('spf', 'mail', 'reject', cause)
    assert.equal(err.message, 'plugin spf reject in hook mail')
    assert.equal(err.code, 'PLUGIN_FAILED')
    assert.equal(err.temporary, true)
    assert.equal(err.cause, cause)
    assert.deepEqual([err.plugin, err.hook, err.failure], ['spf', 'mail', 'reject'])
  })
})
