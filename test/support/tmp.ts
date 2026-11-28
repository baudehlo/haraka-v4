import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** a fresh directory under the OS temp dir, removed when the process exits */
export function tmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `haraka-v4-${prefix}-`))
  process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** writes a tree of files given as { 'a/b.ts': 'text' } */
export function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), text)
  }
}

/** collects everything written to it */
export class Sink {
  text = ''
  write(chunk: string): boolean {
    this.text += chunk
    return true
  }
}
