import { after } from 'node:test'
import { backupTests } from '../../../conformance/store/backup-kit.ts'
import { contractTests } from '../../../conformance/store/contract.ts'
import { lazyPostgres, postgresHarness } from '../../../conformance/store/postgres.ts'
import { upgradeTests } from '../../../conformance/store/upgrade-kit.ts'

const server = lazyPostgres()
after(() => server.stop())

const harness = postgresHarness(server.url)
contractTests(harness)
backupTests(harness)
upgradeTests(harness)
