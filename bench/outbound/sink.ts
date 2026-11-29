import { startSink } from '../../conformance/outbound/sink.ts'

/** The benchmark's receiving MTA in its own process, so its CPU is not charged to the sender: v4 engine, PIPELINING. */
export async function main(): Promise<void> {
  const sink = await startSink({ dsn: false })
  let received = 0
  sink.messages.push = (...m) => {
    received += m.length
    return received
  }
  process.on('message', (m: { cmd?: string }) => {
    if (m.cmd === 'count') process.send?.({ count: received, connections: sink.connections() })
    if (m.cmd === 'stop') void sink.close().then(() => process.exit(0))
  })
  process.send?.({ ready: true, port: sink.port })
}

if (import.meta.main) await main()
