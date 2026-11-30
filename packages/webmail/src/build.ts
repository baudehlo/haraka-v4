import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const UI = fileURLToPath(new URL('../ui/', import.meta.url))

export interface BuildOptions {
  readonly outDir: string
  readonly minify?: boolean
}

export interface BuildResult {
  readonly script: string
  readonly style: string
  readonly bytes: number
}

/**
 * Bundles `ui/main.tsx` with esbuild into `<outDir>/assets/<name>-<hash>.{js,css}` and writes `index.html`
 * pointing at them. esbuild is a dev dependency, loaded only here.
 */
export async function buildUi(opts: BuildOptions): Promise<BuildResult> {
  const esbuild = await import('esbuild')
  await rm(opts.outDir, { recursive: true, force: true })
  await mkdir(opts.outDir, { recursive: true })
  const result = await esbuild.build({
    entryPoints: { app: path.join(UI, 'main.tsx') },
    outdir: path.join(opts.outDir, 'assets'),
    entryNames: '[name]-[hash]',
    assetNames: '[name]-[hash]',
    bundle: true,
    format: 'esm',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    minify: opts.minify ?? true,
    sourcemap: 'linked',
    legalComments: 'linked',
    metafile: true,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const outputs = Object.keys(result.metafile.outputs).map((o) =>
    path.relative(opts.outDir, o).split(path.sep).join('/'),
  )
  const script = outputs.find((o) => /^assets\/app-.*\.js$/.test(o)) as string
  const style = outputs.find((o) => /^assets\/app-.*\.css$/.test(o)) as string
  const template = await readFile(path.join(UI, 'index.html'), 'utf8')
  await writeFile(
    path.join(opts.outDir, 'index.html'),
    template.replace('%SCRIPT%', `./${script}`).replace('%STYLE%', `./${style}`),
  )
  for (const file of ['favicon.svg', 'icon.svg', 'icon-maskable.svg', 'manifest.webmanifest'])
    await writeFile(path.join(opts.outDir, file), await readFile(path.join(UI, file)))
  // The service worker keeps a fixed name: its URL is its identity, and its scope is the folder it is served from.
  await esbuild.build({
    entryPoints: [path.join(UI, 'sw.ts')],
    outfile: path.join(opts.outDir, 'sw.js'),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: opts.minify ?? true,
    logLevel: 'silent',
  })
  const bytes = Object.values(result.metafile.outputs)
    .filter((_, i) => !outputs[i]?.endsWith('.map'))
    .reduce((n, o) => n + o.bytes, 0)
  return { script, style, bytes }
}

if (import.meta.main) {
  const out = process.argv[2] ?? fileURLToPath(new URL('../ui-dist/', import.meta.url))
  const r = await buildUi({ outDir: out })
  process.stdout.write(`built ${r.script} ${r.style} (${r.bytes} bytes) into ${out}\n`)
}

/**
 * True when a file under `ui/` or `src/` changed after `<outDir>/index.html` was written. An installed package has no
 * `ui/` sources, so its shipped app is never stale.
 */
export async function uiIsStale(outDir: string): Promise<boolean> {
  if (!existsSync(UI)) return false
  const built = (await stat(path.join(outDir, 'index.html'))).mtimeMs
  for (const root of [UI, fileURLToPath(new URL('./', import.meta.url))]) {
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && (await stat(path.join(entry.parentPath, entry.name))).mtimeMs > built) return true
    }
  }
  return false
}
