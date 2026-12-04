import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire, isBuiltin } from 'node:module'

import { HarakaError } from '../errors.ts'
import type { AnyPluginDefinition } from '../plugin.ts'
import type { PluginBinding } from '../scope.ts'

export type PluginSource =
  | { readonly kind: 'native'; readonly definition: AnyPluginDefinition; readonly from: string }
  /** A v3 plugin: `path` is the plain file, or the package's directory. The legacy loader takes it from here. */
  | { readonly kind: 'legacy'; readonly form: 'plain' | 'package'; readonly path: string }

export const isDefinition = (v: unknown): v is AnyPluginDefinition =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { name?: unknown }).name === 'string' &&
  ['plugin', 'check', 'policy'].includes((v as { kind?: unknown }).kind as string)

/** v4 source has an ESM default export; a v3 plain file assigns to `exports`. */
const NATIVE_SOURCE = /^\s*export\s+default\b/m

async function definitionOf(file: string): Promise<AnyPluginDefinition | undefined> {
  const mod = (await import(pathToFileURL(file).href)) as { default?: unknown }
  return isDefinition(mod.default) ? mod.default : undefined
}

export interface ResolveOptions {
  /** The install root: `plugins/<name>.{ts,js}` and `node_modules/` are looked up from here. */
  readonly root: string
  /** Library mode: plugins passed by value, matched by name first. */
  readonly byValue?: readonly AnyPluginDefinition[]
  /** Searched last for a v3 plain `<dir>/<name>.js`, as v3 searched its own core plugins after the install's. */
  readonly fallbackDirs?: readonly string[]
}

/**
 * Finds one config/plugins name (00 §5): a definition passed by value; `plugins/<name>.ts` or an ESM `.js` with a
 * default export (native); another `plugins/<name>.js` (v3 plain file); then the package `haraka-plugin-<name>`, the
 * package directory `plugins/<name>/` or the package `<name>`, native when its default export is a definition, else a
 * v3 package plugin.
 */
export async function resolvePlugin(binding: PluginBinding, options: ResolveOptions): Promise<PluginSource> {
  const name = binding.plugin
  const given = options.byValue?.find((d) => d.name === name)
  if (given !== undefined) return { kind: 'native', definition: given, from: 'value' }
  const dir = path.join(options.root, 'plugins')
  for (const ext of ['.ts', '.mjs', '.js']) {
    const file = path.join(dir, `${name}${ext}`)
    if (!fs.existsSync(file)) continue
    if (ext === '.js' && !NATIVE_SOURCE.test(fs.readFileSync(file, 'utf8'))) {
      return { kind: 'legacy', form: 'plain', path: file }
    }
    const definition = await definitionOf(file)
    if (definition === undefined)
      throw new HarakaError('PLUGIN_INVALID', `${file} has no plugin definition as its default export`)
    return { kind: 'native', definition, from: file }
  }
  const req = createRequire(path.join(options.root, 'package.json'))
  // v3's order (plugins.js _get_plugin_path): the npm package, a package directory in plugins/, then the bare name
  for (const pkg of [`haraka-plugin-${name}`, `./plugins/${name}`, name]) {
    // v3 config/plugins lists `tls`; Node's own modules are never plugins
    if (isBuiltin(pkg)) continue
    if (pkg.startsWith('./') && !fs.existsSync(path.join(dir, name, 'package.json'))) continue
    let main: string
    try {
      main = req.resolve(pkg)
    } catch {
      continue
    }
    const definition = await definitionOf(main)
    if (definition !== undefined) return { kind: 'native', definition, from: pkg }
    return { kind: 'legacy', form: 'package', path: path.dirname(req.resolve(`${pkg}/package.json`)) }
  }
  for (const fallback of options.fallbackDirs ?? []) {
    const file = path.join(fallback, `${name}.js`)
    if (fs.existsSync(file)) return { kind: 'legacy', form: 'plain', path: file }
  }
  throw new HarakaError('PLUGIN_NOT_FOUND', `plugin ${name} not found in ${dir} or node_modules`)
}
