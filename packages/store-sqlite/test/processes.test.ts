import { backupTests } from '../../../conformance/store/backup-kit.ts'
import { contractTests } from '../../../conformance/store/contract.ts'
import { sqliteProcessHarness } from '../../../conformance/store/sqlite-processes.ts'

contractTests(sqliteProcessHarness)
backupTests(sqliteProcessHarness)
