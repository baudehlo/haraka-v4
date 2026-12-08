import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import config from '@haraka/config'
import { copyConfig, memoizeConfigReads } from '../src/config-memo.ts'
import { projectConfig } from '../src/connection.ts'

// An install's own haraka-config 1.x: reads the file on every get(), with no check of its own on the name
const ownConfig = `
const fs = require('node:fs')
const path = require('node:path')
class Config {
  static reads = 0
  constructor(root_path) { this.root_path = root_path }
  arrange_args([name, ...rest]) {
    const type = rest.find((a) => typeof a === 'string') ?? 'value'
    return [name, type, rest.find((a) => typeof a === 'function'), rest.find((a) => a && typeof a === 'object')]
  }
  get(...args) {
    const [name, type] = this.arrange_args(args)
    Config.reads++
    const file = path.resolve(this.root_path, name)
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    return type === 'list' ? text.split('\\n').filter(Boolean) : text.trim() || null
  }
  module_config(dir) { return new Config(path.join(dir, 'config')) }
}
module.exports = new Config(path.join(__dirname, 'config'))
module.exports.Config = Config
`

let install: string
before(() => {
  install = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-v4-config-memo-'))
  fs.mkdirSync(path.join(install, 'config'))
  fs.mkdirSync(path.join(install, 'node_modules', 'haraka-config'), { recursive: true })
  fs.writeFileSync(path.join(install, 'node_modules', 'haraka-config', 'index.js'), ownConfig)
})
after(() => fs.rmSync(install, { recursive: true, force: true }))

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

  it("memoises an install's own haraka-config; a file created after a lookup is read at once, as v3 does", () => {
    const own = projectConfig(install)
    const cfg = own.module_config(install)
    assert.deepEqual(cfg.get('appears_list', 'list'), [])
    assert.deepEqual(cfg.get('appears_list', 'list'), [])
    assert.equal(own.Config.reads, 1)
    fs.writeFileSync(path.join(install, 'config', 'appears_list'), 'x\n')
    assert.deepEqual(cfg.get('appears_list', 'list'), ['x'])
    assert.deepEqual(cfg.get('appears_list', 'list'), ['x'])
    assert.equal(own.Config.reads, 2)
    assert.equal(cfg.get('x.json'), null)
    assert.equal(own.Config.reads, 3)
  })

  it('an install without its own haraka-config gets @haraka/config, which caches by itself', () => {
    assert.equal(projectConfig(os.tmpdir()), config)
  })

  it("rejects relative path traversal through an install's own haraka-config and strips prototype-polluting keys in copyConfig", () => {
    fs.writeFileSync(path.join(install, 'secret'), 'leaked\n')
    const cfg = projectConfig(install).module_config(install)
    assert.throws(() => cfg.get('../secret'), /escapes the config directory/)
    assert.throws(() => cfg.get('../secret', 'list'), /escapes the config directory/)
    assert.throws(() => cfg.get('../secret', { no_watch: true }), /escapes the config directory/)

    // copyConfig must never invoke Object.prototype.__proto__ setter or copy forbidden keys
    const dirty = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"p":1},"prototype":{"p":2},"ok":1}')
    const copied = copyConfig(dirty) as Record<string, unknown>
    assert.equal(Object.getPrototypeOf(copied), Object.prototype)
    assert.equal(Object.hasOwn(copied, '__proto__'), false)
    assert.equal(Object.hasOwn(copied, 'constructor'), false)
    assert.equal(Object.hasOwn(copied, 'prototype'), false)
    assert.equal(copied.ok, 1)
    assert.equal('polluted' in {}, false)
  })
})
