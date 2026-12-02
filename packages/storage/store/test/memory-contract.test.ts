import { backupTests } from '../../../../conformance/store/backup-kit.ts'
import { contractTests } from '../../../../conformance/store/contract.ts'
import { memoryHarness } from '../../../../conformance/store/memory.ts'
import { perUserTests } from '../../../../conformance/store/per-user-kit.ts'

contractTests(memoryHarness)
backupTests(memoryHarness)
perUserTests(memoryHarness)
