import { setTimeout as sleep } from 'node:timers/promises'
import { closedPort } from '@haraka/testing'
import { type Container, docker, runDetached } from './docker.ts'

export interface Valkey {
  readonly port: number
  readonly password: string
  restart(): Promise<void>
  stop(): Promise<void>
}

/** valkey/valkey (BSD-3-Clause) on 127.0.0.1; a fixed host port so `docker restart` keeps it */
export async function startValkey(base: string): Promise<Valkey> {
  const password = 'haraka-test'
  let port = 0
  let container: Container | undefined
  // another run can take the free port before Docker binds it
  for (let attempt = 1; !container; attempt++) {
    port = await closedPort()
    const args = ['-p', `127.0.0.1:${port}:6379`, 'valkey/valkey:latest', 'valkey-server', '--requirepass', password]
    container = await runDetached(base, [...args, '--save', '', '--appendonly', 'no']).catch((err: Error) => {
      if (attempt >= 5 || !/port is already allocated|address already in use/i.test(err.message)) throw err
      return undefined
    })
  }
  const { name } = container
  const ready = async () => {
    for (let i = 0; i < 300; i++) {
      const pong = await docker(['exec', name, 'valkey-cli', '-a', password, '--no-auth-warning', 'ping']).catch(
        () => '',
      )
      if (pong.trim() === 'PONG') return
      await sleep(100)
    }
    throw new Error('valkey did not start')
  }
  await ready()
  return {
    port,
    password,
    async restart() {
      await docker(['restart', name])
      await ready()
    },
    stop: container.stop,
  }
}

/** One container per test file, started by the first `get()`. */
export function lazyValkey(base: string): { get(): Promise<Valkey>; stop(): Promise<void> } {
  let started: Promise<Valkey> | undefined
  return {
    get: () => {
      started ??= startValkey(base)
      return started
    },
    stop: async () => (started ? (await started).stop() : undefined),
  }
}
