import { backupTests } from '../../../conformance/store/backup-kit.ts'
import { contractTests } from '../../../conformance/store/contract.ts'
import { memoryHarness } from '../../../conformance/store/memory.ts'

contractTests(memoryHarness)
backupTests(memoryHarness)
