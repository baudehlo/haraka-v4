import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { builtinPlugins } from '../src/create-server.ts'

const createServerUrl = new URL('../src/create-server.ts', import.meta.url).href

/** Whether `builtinPlugins` for these config/plugins names imports @haraka/mailauth, in a fresh process. */
const importsMailauth = (names: readonly string[]): boolean =>
  execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `import module from 'node:module'
let imported = false
module.registerHooks({ resolve(specifier, context, next) { if (specifier === '@haraka/mailauth') imported = true; return next(specifier, context) } })
const { builtinPlugins } = await import(${JSON.stringify(createServerUrl)})
await builtinPlugins(null, new Set(${JSON.stringify(names)}))
process.stdout.write('\\nimported=' + imported + '\\n')`,
  ])
    .toString()
    .includes('\nimported=true\n')

describe('built-in plugins', () => {
  it('imports @haraka/mailauth only when config/plugins names one of its plugins', () => {
    assert.equal(importsMailauth(['dkim_sign', 'rspamd']), false)
    assert.equal(importsMailauth(['dmarc']), true)
  })

  it('returns each lazily imported plugin under the name config/plugins uses', async () => {
    const always = new Set((await builtinPlugins(null, new Set())).map((d) => d.name))
    const lazy = (await builtinPlugins(null)).map((d) => d.name).filter((n) => !always.has(n))
    assert.ok(lazy.length > 0)
    for (const name of lazy) {
      const got = (await builtinPlugins(null, new Set([name]))).map((d) => d.name).filter((n) => !always.has(n))
      assert.deepEqual(got, [name])
    }
  })
})
