import { after } from 'node:test'
import { groupwareTests } from '../../../conformance/store/groupware-kit.ts'
import { postgresGroupwareHarness } from '../../../conformance/store/groupware-postgres.ts'
import { lazyPostgres } from '../../../conformance/store/postgres.ts'

const server = lazyPostgres()
after(() => server.stop())

groupwareTests(postgresGroupwareHarness(server.url))
