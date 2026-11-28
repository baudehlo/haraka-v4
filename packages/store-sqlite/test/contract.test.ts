import { contractTests } from '../../../conformance/store/contract.ts'
import { sqliteHarness } from '../../../conformance/store/sqlite.ts'

contractTests(sqliteHarness)
