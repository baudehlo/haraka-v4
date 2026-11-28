import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInherit, type Runner } from './lib/process.ts'

const tsc = path.resolve('node_modules/typescript/bin/tsc')

/**
 * Emits .js + .d.ts into packages/<name>/dist (published packages cannot ship .ts: Node will not strip types under
 * node_modules), then imports every emitted entry so a broken emit fails here.
 */
export async function build(packagesDir = 'packages', run: Runner = runInherit): Promise<string[]> {
  const failures: string[] = []
  for (const name of fs.readdirSync(packagesDir).sort()) {
    const dir = path.join(packagesDir, name)
    const config = path.join(dir, 'tsconfig.build.json')
    if (!fs.existsSync(config)) continue
    fs.rmSync(path.join(dir, 'dist'), { recursive: true, force: true })
    if ((await run(process.execPath, [tsc, '-p', config])) !== 0) {
      failures.push(`${name}: tsc failed`)
      continue
    }
    try {
      await import(pathToFileURL(path.resolve(dir, 'dist', 'index.js')).href)
    } catch (err) {
      failures.push(`${name}: dist/index.js does not load: ${(err as Error).message}`)
    }
  }
  return failures
}

if (import.meta.main) {
  const failures = await build()
  for (const f of failures) process.stderr.write(`build: ${f}\n`)
  process.exitCode = failures.length ? 1 : 0
}
