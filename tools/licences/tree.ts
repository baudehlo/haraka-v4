import fs from 'node:fs'
import path from 'node:path'

export interface InstalledPackage {
  name: string
  version: string
  /** the SPDX expression, or UNKNOWN when the manifest has none */
  licence: string
  dev: boolean
  path: string
}

interface LockEntry {
  link?: boolean
  /** `devOptional` packages are also optional deps of production code, so only `dev` counts as dev-only */
  dev?: boolean
}

type Manifest = { name?: string; version?: string; license?: unknown; licenses?: unknown }

/** reads `license`, the legacy `{ type }` object and the legacy `licenses` array (alternatives, so joined by OR) */
export function licenceOf(manifest: Manifest): string {
  const typeOf = (v: unknown) => (typeof v === 'string' ? v : (v as { type?: unknown } | null)?.type)
  const single = typeOf(manifest.license)
  if (typeof single === 'string' && single.trim()) return single.trim()
  if (Array.isArray(manifest.licenses)) {
    const types = manifest.licenses.map(typeOf).filter((t): t is string => typeof t === 'string')
    if (types.length) return types.length === 1 ? (types[0] as string) : `(${types.join(' OR ')})`
  }
  return 'UNKNOWN'
}

/**
 * Walks the installed tree as npm recorded it in node_modules/.package-lock.json (falling back to package-lock.json),
 * and reads each licence from the package.json on disk: that is the code that actually runs.
 */
export function installedPackages(root = process.cwd()): InstalledPackage[] {
  const hidden = path.join(root, 'node_modules', '.package-lock.json')
  const lockFile = fs.existsSync(hidden) ? hidden : path.join(root, 'package-lock.json')
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')) as { packages: Record<string, LockEntry> }
  const out: InstalledPackage[] = []
  for (const [rel, entry] of Object.entries(lock.packages)) {
    if (!rel.includes('node_modules/') || entry.link) continue
    const manifestFile = path.join(root, rel, 'package.json')
    if (!fs.existsSync(manifestFile)) continue
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as Manifest
    const name = manifest.name ?? rel.slice(rel.lastIndexOf('node_modules/') + 'node_modules/'.length)
    out.push({
      name,
      version: manifest.version ?? '0.0.0',
      licence: licenceOf(manifest),
      dev: entry.dev === true,
      path: rel,
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}
