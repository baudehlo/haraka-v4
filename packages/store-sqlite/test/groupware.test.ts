import { groupwareTests } from '../../../conformance/store/groupware-kit.ts'
import { sqliteGroupwareHarness } from '../../../conformance/store/groupware-sqlite.ts'

groupwareTests(sqliteGroupwareHarness)
