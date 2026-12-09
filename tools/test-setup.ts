import { existsSync } from 'node:fs'
import path from 'node:path'
import * as adminUi from '../packages/services/admin-ui/src/build.ts'
import * as webmail from '../packages/services/webmail/src/build.ts'

/**
 * Builds the browser apps the tests' servers serve. A server started on a package's ui-dist builds it there when it is
 * missing (the webmail's also when stale); test files run in parallel, and one swapping in its build while another
 * server lists the directory makes that server's reads fail. Built once before the run, the directory never changes
 * during it.
 */
export async function buildUis(
  dirs = { webmail: webmail.DEFAULT_ASSETS, admin: adminUi.DEFAULT_ASSETS },
): Promise<void> {
  const missing = (dir: string) => !existsSync(path.join(dir, 'index.html'))
  if (missing(dirs.webmail) || (await webmail.uiIsStale(dirs.webmail))) await webmail.buildUi({ outDir: dirs.webmail })
  if (missing(dirs.admin)) await adminUi.buildUi({ outDir: dirs.admin })
}

/** `--test-global-setup` of `npm test`, `test:file` and `test:coverage`. */
export const globalSetup = () => buildUis()
