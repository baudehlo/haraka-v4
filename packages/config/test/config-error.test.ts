import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { HarakaError } from '@haraka/core'
import { ConfigError } from '@haraka/config'

describe('ConfigError', () => {
  it('is a HarakaError that carries its issues', () => {
    const issues = [{ file: 'smtp.ini', path: ['main', 'port'], message: 'not an int', line: 3 }]
    const err = new ConfigError('CONFIG_INVALID', 'smtp.ini is invalid', issues)
    assert.ok(err instanceof HarakaError)
    assert.equal(err.name, 'ConfigError')
    assert.equal(err.code, 'CONFIG_INVALID')
    assert.equal(err.temporary, false)
    assert.deepEqual(err.issues, issues)
  })
})
