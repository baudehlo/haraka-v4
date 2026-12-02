import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { builtinPlugins } from '../src/create-server.ts'

const createServerUrl = new URL('../src/create-server.ts', import.meta.url).href

const WATCHED = [
  '@haraka/mailauth',
  '@haraka/dav',
  '@haraka/store-postgres',
  '@haraka/search-postgres',
  '@haraka/blob-s3',
]

/** Which of `WATCHED` a fresh process imports to load the server and `builtinPlugins` for these config/plugins names. */
const imported = (names: readonly string[]): string[] =>
  JSON.parse(
    /\nimported=(.*)\n/.exec(
      execFileSync(process.execPath, [
        '--input-type=module',
        '-e',
        `import module from 'node:module'
const imported = new Set()
const watched = new Set(${JSON.stringify(WATCHED)})
module.registerHooks({ resolve(specifier, context, next) { if (watched.has(specifier)) imported.add(specifier); return next(specifier, context) } })
const { builtinPlugins } = await import(${JSON.stringify(createServerUrl)})
await builtinPlugins(null, new Set(${JSON.stringify(names)}))
process.stdout.write('\\nimported=' + JSON.stringify([...imported].sort()) + '\\n')`,
      ]).toString(),
    )?.[1] as string,
  )

describe('built-in plugins', () => {
  it('imports the store drivers, @haraka/mailauth and @haraka/dav only when the config selects them', () => {
    assert.deepEqual(imported(['dkim_sign', 'rspamd']), [])
    assert.deepEqual(imported(['dmarc', 'imip']), ['@haraka/dav', '@haraka/mailauth'])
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
