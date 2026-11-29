import { createIpcNotifierHub } from '../../src/index.ts'

/** The supervisor stand-in: runs the hub until killed. */
if (import.meta.main) {
  await createIpcNotifierHub(JSON.parse(process.argv[2] as string))
  process.send?.({ ready: true })
}
