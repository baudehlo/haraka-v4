import { type ChildProcess, spawn } from 'node:child_process'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { closedPort, waitFor } from '@haraka/testing'
import { type Container, docker, runDetached } from '../../../../conformance/lib/docker.ts'
import { withoutCoverage } from '../../../../conformance/lib/spawn.ts'
import type { WireBeacon } from '../src/subscriptions.ts'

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

const fixture = (name: string) => path.join(import.meta.dirname, 'fixtures', name)

export interface Peer {
  readonly child: ChildProcess
  readonly got: WireBeacon[]
  send(message: unknown): void
}

/** a child process running fixtures/<script> with `config`; it reports each beacon it receives */
export async function startPeer(script: string, config: unknown): Promise<Peer> {
  const child = spawn(process.execPath, [fixture(script), JSON.stringify(config)], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    // the hub is killed -9 in the IPC test (decision N7)
    env: withoutCoverage(process.env),
  })
  const got: WireBeacon[] = []
  let ready = false
  child.on('message', (m: { ready?: boolean; got?: WireBeacon }) => {
    if (m.ready) ready = true
    if (m.got) got.push(m.got)
  })
  await waitFor(() => ready, `${script} ready`)
  return { child, got, send: (message) => child.send(message as object) }
}
