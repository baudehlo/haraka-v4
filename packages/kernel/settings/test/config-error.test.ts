import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { ConfigError } from '@haraka/settings'

describe('ConfigError', () => {
  it('carries its code, the temporary flag and its issues', () => {
    const issues = [{ file: 'smtp.ini', path: ['main', 'port'], message: 'not an int', line: 3 }]
    const err = new ConfigError('CONFIG_INVALID', 'smtp.ini is invalid', issues)
    assert.ok(err instanceof Error)
    assert.equal(err.name, 'ConfigError')
    assert.equal(err.message, 'smtp.ini is invalid')
    assert.equal(err.code, 'CONFIG_INVALID')
    assert.equal(err.temporary, false)
    assert.deepEqual(err.issues, issues)
  })
})
