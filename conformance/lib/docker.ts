import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

/** `bin` is injectable so the runners are testable without Docker */
export async function docker(args: string[], bin = 'docker'): Promise<string> {
  const { stdout } = await exec(bin, args, { maxBuffer: 256 * 2 ** 20 })
  return stdout
}

/** a black-box container (07 §10a.3: reference servers run only as containers) */
export async function runDetached(name: string, args: string[], bin = 'docker'): Promise<{ stop(): Promise<void> }> {
  await docker(['rm', '-f', name], bin).catch(() => '')
  await docker(['run', '-d', '--name', name, ...args], bin)
  return { stop: async () => void (await docker(['rm', '-f', name], bin)) }
}
