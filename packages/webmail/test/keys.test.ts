import assert from 'node:assert/strict'
import { test } from 'node:test'
import { KeyMap, SHORTCUTS } from '../src/keys.ts'

test('single keys, prefixes, fields and modifiers', () => {
  const k = new KeyMap()
  assert.equal(k.command({ key: 'j' }), 'next')
  assert.equal(k.command({ key: '#' }), 'delete')
  assert.equal(k.command({ key: 'U' }), 'markUnread')
  assert.equal(k.command({ key: 'q' }), null)
  assert.equal(k.command({ key: 'g' }), null)
  assert.equal(k.command({ key: 'i' }), 'goInbox')
  assert.equal(k.command({ key: 'g' }), null)
  assert.equal(k.command({ key: 'q' }), null)
  assert.equal(k.command({ key: 'j' }), 'next')
  assert.equal(k.command({ key: '*' }), null)
  assert.equal(k.command({ key: 'a' }), 'selectAll')
  assert.equal(k.command({ key: '*' }), null)
  assert.equal(k.command({ key: 'n' }), null)
  assert.equal(k.command({ key: 'j', inField: true }), null)
  assert.equal(k.command({ key: 'Escape', inField: true }), 'back')
  assert.equal(k.command({ key: 'Enter', ctrlKey: true, inField: true }), 'send')
  assert.equal(k.command({ key: 'Enter', metaKey: true }), 'send')
  assert.equal(k.command({ key: 'r', metaKey: true }), null)
  assert.ok(SHORTCUTS.some(([, c]) => c === 'help'))
})
