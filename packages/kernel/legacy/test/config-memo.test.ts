import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { copyConfig, memoizeConfigReads, stopLegacyConfigWatchers } from '../src/config-memo.ts'
import { projectConfig } from '../src/connection.ts'

class FakeConfig {
  reads = 0
  callbacks: ((...a: unknown[]) => unknown)[] = []
  root_path = '/cfg'
  arrange_args(args: unknown[]) {
    const [name, ...rest] = args
    const cb = rest.find((a) => typeof a === 'function')
    const options = rest.find((a) => a !== null && typeof a === 'object')
    const type = rest.find((a) => typeof a === 'string') ?? 'value'
    return [name, type, cb, options]
  }
  get(..._args: unknown[]) {
    this.reads++
    this.callbacks.push(_args[2] as (...a: unknown[]) => unknown)
    return { main: { list: ['a'] } }
  }
}

describe('config memo', () => {
  it('reads a file once until haraka-config reloads it, and hands out copies', () => {
    const cfg = new FakeConfig()
    memoizeConfigReads(cfg)
    memoizeConfigReads(cfg)
    const a = cfg.get('x.ini', 'ini') as { main: { list: string[] } }
    a.main.list.push('changed')
    const b = cfg.get('x.ini', 'ini')
    assert.equal(cfg.reads, 1)
    assert.deepEqual(b, { main: { list: ['a'] } })
    let told = 0
    cfg.get('x.ini', 'ini', () => told++)
    assert.equal(cfg.reads, 2)
    cfg.callbacks[0]?.()
    cfg.callbacks[1]?.()
    assert.equal(told, 1)
    cfg.get('x.ini', 'ini')
    assert.equal(cfg.reads, 3)
    cfg.get('y.ini', 'ini', { no_watch: true })
    cfg.get('y.ini', 'ini', { no_watch: true })
    assert.equal(cfg.reads, 5)
  })

  it('copies plain data only', () => {
    const re = /x/
    const buf = Buffer.from('ab')
    const nul = Object.assign(Object.create(null), { k: 1 })
    const out = copyConfig({ re, buf, nul, n: null, s: 's' }) as Record<string, unknown>
    assert.equal(out.re, re)
    assert.notEqual(out.buf, buf)
    assert.deepEqual(out.buf, buf)
    assert.notEqual(out.nul, nul)
    assert.equal(Object.getPrototypeOf(out.nul), null)
    assert.equal(out.n, null)
  })

  it('reads a file created after a lookup at once, as v3 does', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-v4-config-memo-'))
    try {
      const config = projectConfig(root).module_config(root)
      assert.deepEqual(config.get('appears_list', 'list'), [])
      fs.mkdirSync(path.join(root, 'config'), { recursive: true })
      fs.writeFileSync(path.join(root, 'config', 'appears_list'), 'x\n')
      assert.deepEqual(config.get('appears_list', 'list'), ['x'])
      assert.deepEqual(config.get('appears_list', 'list'), ['x'])
      assert.deepEqual(config.get('x.json'), {})
    } finally {
      stopLegacyConfigWatchers(root)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('stopLegacyConfigWatchers stops matching configs and clears their memo entries', () => {
    class WatchableConfig extends FakeConfig {
      stopped: string[] = []
      stop_watching(name: string) {
        this.stopped.push(name)
      }
    }
    const a = new WatchableConfig()
    a.root_path = '/tmp/haraka-stop-a/config'
    const b = new WatchableConfig()
    b.root_path = '/tmp/haraka-stop-b/config'
    memoizeConfigReads(a)
    a.get('a.ini', 'ini')
    b.get('b.ini', 'ini')
    stopLegacyConfigWatchers('/tmp/haraka-stop-a')
    assert.deepEqual(a.stopped, ['a.ini'])
    assert.deepEqual(b.stopped, [])
    stopLegacyConfigWatchers()
    assert.deepEqual(b.stopped, ['b.ini'])
  })

  it('rejects relative path traversal before probing the filesystem and strips prototype-polluting keys in copyConfig', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-v4-config-sec-'))
    try {
      fs.mkdirSync(path.join(root, 'config'), { recursive: true })
      const config = projectConfig(root).module_config(root)
      assert.throws(() => config.get('../../etc/passwd'), /escapes the config directory/)
      assert.throws(() => config.get('../secret.ini', 'ini'), /escapes the config directory/)
      assert.throws(() => config.get('../secret.ini', { no_watch: true }), /escapes the config directory/)

      // copyConfig must never invoke Object.prototype.__proto__ setter or copy forbidden keys
      const dirty = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"p":1},"prototype":{"p":2},"ok":1}')
      const copied = copyConfig(dirty) as Record<string, unknown>
      assert.equal(Object.getPrototypeOf(copied), Object.prototype)
      assert.equal(Object.hasOwn(copied, '__proto__'), false)
      assert.equal(Object.hasOwn(copied, 'constructor'), false)
      assert.equal(Object.hasOwn(copied, 'prototype'), false)
      assert.equal(copied.ok, 1)
      assert.equal('polluted' in {}, false)
    } finally {
      stopLegacyConfigWatchers(root)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
