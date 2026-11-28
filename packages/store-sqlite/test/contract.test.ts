import { backupTests } from '../../../conformance/store/backup-kit.ts'
import { contractTests } from '../../../conformance/store/contract.ts'
import { upgradeTests } from '../../../conformance/store/upgrade-kit.ts'
import { sqliteHarness } from '../../../conformance/store/sqlite.ts'

contractTests(sqliteHarness)
backupTests(sqliteHarness)
upgradeTests(sqliteHarness)
