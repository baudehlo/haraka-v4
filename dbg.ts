import { RawImap } from './conformance/clients/imap-raw.ts'
import { startImap } from './packages/imap/test/support/fixtures.ts'
const s = await startImap()
const c = new RawImap(s.port)
await c.greeting
console.log(await c.run('LOGIN alice pw'))
console.log(await c.run("SELECT !#$&'+,-.0123456789:;<=>?@^_`|[}"))
console.log(await c.run('LIST "" !#$&\'+,-.0123456789:;<=>?@^_`|[}%*'))
console.log(s.lines.filter((l) => /ERROR|WARN/.test(l)).join(''))
c.close()
await s.close()
