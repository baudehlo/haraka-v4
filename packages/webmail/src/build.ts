import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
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
  const script = outputs.find((o) => /^assets\/app-.*\.js$/.test(o))
  const style = outputs.find((o) => /^assets\/app-.*\.css$/.test(o))
  if (script === undefined || style === undefined) throw new Error(`unexpected esbuild outputs: ${outputs.join(', ')}`)
  const template = await readFile(path.join(UI, 'index.html'), 'utf8')
  await writeFile(
    path.join(opts.outDir, 'index.html'),
    template.replace('%SCRIPT%', `./${script}`).replace('%STYLE%', `./${style}`),
  )
  await writeFile(path.join(opts.outDir, 'favicon.svg'), await readFile(path.join(UI, 'favicon.svg')))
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
