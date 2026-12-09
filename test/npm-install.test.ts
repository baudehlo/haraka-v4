import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { before, describe, it } from 'node:test'
import { promisify } from 'node:util'
import { withoutCoverage } from '../conformance/lib/spawn.ts'
import { stageDist } from '../tools/dist-stage.ts'
import { workspaceDirs } from '../tools/lib/workspaces.ts'
import { tmpDir } from './support/tmp.ts'

/**
 * Real npm installs of the packed `haraka` and `haraka-suite` tarballs (built `dist/`, as published) into temporary
 * prefixes. The workspace packages are not on the registry, so each tarball names its workspace dependencies as
 * `file:` tarballs; third-party dependencies come from the npm cache or the registry.
 */

const ROOT = path.join(import.meta.dirname, '..')
const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')
const run = promisify(execFile)

// npm run ci passes npm_config_* (local prefix, global …) to its children; the installs here must not inherit them
const env = withoutCoverage(
  Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toLowerCase().startsWith('npm_'))),
)

interface Result {
  readonly code: number
  readonly out: string
}

async function sh(cwd: string, command: string, ...args: string[]): Promise<Result> {
  try {
    const { stdout, stderr } = await run(command, args, { cwd, env, maxBuffer: 16 << 20 })
    return { code: 0, out: stdout + stderr }
  } catch (err) {
    const e = err as { code: number; stdout: string; stderr: string }
    return { code: e.code, out: e.stdout + e.stderr }
  }
}

const npm = (cwd: string, ...args: string[]) =>
  sh(cwd, 'npm', ...args, '--no-audit', '--no-fund', '--prefer-offline', '--update-notifier=false')

/** Runs `fn` over `items`, as many at a time as there are CPUs: one tsc per package at once would exhaust memory. */
async function eachParallel<T>(items: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item)
  }
  await Promise.all(Array.from({ length: os.availableParallelism() }, worker))
}

/** Builds and packs every workspace package into `<work>/tarballs`; resolves to the tarball path by package name. */
async function packWorkspace(work: string): Promise<Map<string, string>> {
  const dirs = workspaceDirs(ROOT)
  const stage = path.join(work, 'stage')
  const tarballs = path.join(work, 'tarballs')
  fs.mkdirSync(tarballs)
  await eachParallel(dirs, async (dir) => {
    fs.cpSync(path.join(ROOT, dir), path.join(stage, dir), {
      recursive: true,
      filter: (src) => !/[/\\](node_modules|dist)$/.test(src),
    })
    const build = ['-p', path.join(ROOT, dir, 'tsconfig.build.json'), '--outDir', path.join(stage, dir, 'dist')]
    const r = await sh(ROOT, process.execPath, tsc, ...build, '--declaration', 'false', '--declarationMap', 'false')
    assert.equal(r.code, 0, `${dir}: ${r.out}`)
  })
  stageDist({ root: stage, dirs })
  const manifests = dirs.map((dir) => {
    const file = path.join(stage, dir, 'package.json')
    return { dir, file, pkg: JSON.parse(fs.readFileSync(file, 'utf8')) }
  })
  const tarball = new Map(
    manifests.map(({ pkg }) => [
      pkg.name as string,
      path.join(tarballs, `${pkg.name.replace('@', '').replace('/', '-')}-${pkg.version}.tgz`),
    ]),
  )
  await eachParallel(manifests, async ({ dir, file, pkg }) => {
    for (const [dep, spec] of Object.entries<string>(pkg.dependencies ?? {}))
      pkg.dependencies[dep] = tarball.has(dep) ? `file:${tarball.get(dep)}` : spec
    delete pkg.devDependencies
    fs.writeFileSync(file, JSON.stringify(pkg))
    const r = await npm(path.join(stage, dir), 'pack', '--pack-destination', tarballs)
    assert.equal(r.code, 0, `${dir}: ${r.out}`)
  })
  return tarball
}

describe('npm installs of haraka and haraka-suite', { timeout: 280_000 }, () => {
  const work = tmpDir('npm-install')
  let haraka = ''
  let suite = ''
  const global = (prefix: string, ...args: string[]) => npm(work, ...args, '-g', '--prefix', path.join(work, prefix))
  const bin = (prefix: string, name: string, cwd: string, ...args: string[]) =>
    sh(cwd, path.join(work, prefix, 'bin', name), ...args)

  /** quickstart, then commands that load the suite: its services and plugins, and the directory. */
  async function suiteWorks(haraka: (...args: string[]) => Promise<Result>) {
    const help = await haraka('--help')
    assert.match(help.out, /haraka quickstart/)
    const qs = await haraka('quickstart', 'example.test', '--dir', 'q', '--no-doctor', '--password', 'pw-123456789')
    assert.equal(qs.code, 0, qs.out)
    assert.match((await haraka('config', 'check', '-c', 'q')).out, /^config OK/)
    assert.match((await haraka('auth', '-c', 'q', 'user', 'list')).out, /^admin@example\.test\t/)
  }

  before(async () => {
    const tarballs = await packWorkspace(work)
    haraka = tarballs.get('haraka') as string
    suite = tarballs.get('haraka-suite') as string
  })

  it('haraka alone: the MTA; a suite command names haraka-suite', async () => {
    assert.equal((await global('mta', 'install', haraka)).code, 0)
    assert.deepEqual(fs.readdirSync(path.join(work, 'mta', 'bin')), ['haraka'])
    assert.doesNotMatch((await bin('mta', 'haraka', work, '--help')).out, /quickstart/)
    const auth = await bin('mta', 'haraka', work, 'auth')
    assert.equal(auth.code, 2)
    assert.match(auth.out, /^haraka auth is a haraka-suite command: install haraka-suite/)
  })

  it('haraka-suite alone: the haraka-suite command runs the suite, and the nested haraka finds it too', async () => {
    assert.equal((await global('suite', 'install', suite)).code, 0)
    assert.deepEqual(fs.readdirSync(path.join(work, 'suite', 'bin')), ['haraka-suite'])
    const cwd = fs.mkdtempSync(path.join(work, 'run-'))
    await suiteWorks((...args) => bin('suite', 'haraka-suite', cwd, ...args))
    // without -c the current directory is the install, as in v3
    assert.match((await bin('suite', 'haraka-suite', path.join(cwd, 'q'), 'config', 'check')).out, /^config OK/)
    // npm links no bin of a dependency in a global install; haraka's own bin still finds the suite from inside it
    const nested = path.join(work, 'suite', 'lib', 'node_modules', 'haraka-suite', 'node_modules', 'haraka')
    assert.match((await sh(cwd, path.join(nested, 'dist', 'bin.js'), '--help')).out, /haraka quickstart/)
  })

  it('haraka and haraka-suite side by side, in either order: haraka runs the suite', async () => {
    for (const [prefix, order] of [
      ['both', [haraka, suite]],
      ['both-reversed', [suite, haraka]],
    ] as const) {
      for (const tarball of order) assert.equal((await global(prefix, 'install', tarball)).code, 0)
      assert.deepEqual(fs.readdirSync(path.join(work, prefix, 'bin')).sort(), ['haraka', 'haraka-suite'])
    }
    const cwd = fs.mkdtempSync(path.join(work, 'run-'))
    await suiteWorks((...args) => bin('both', 'haraka', cwd, ...args))
    assert.equal((await global('both', 'rm', 'haraka-suite')).code, 0)
    assert.equal((await bin('both', 'haraka', cwd, 'auth')).code, 2)
  })

  it('haraka-suite in a project: npx haraka and npx haraka-suite run the suite', async () => {
    const project = path.join(work, 'project')
    fs.mkdirSync(project)
    fs.writeFileSync(path.join(project, 'package.json'), '{"name":"project","private":true}\n')
    assert.equal((await npm(project, 'install', suite)).code, 0)
    await suiteWorks((...args) => sh(project, 'npx', '--no-install', 'haraka', ...args))
    assert.match((await sh(project, 'npx', '--no-install', 'haraka-suite', '--help')).out, /haraka quickstart/)
  })
})
