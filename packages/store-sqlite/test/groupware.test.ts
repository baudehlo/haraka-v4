import { groupwareTests } from '../../../conformance/store/groupware-kit.ts'
import { sqliteGroupwareHarness, sqliteProcessGroupwareHarness } from '../../../conformance/store/groupware-sqlite.ts'

groupwareTests(sqliteGroupwareHarness)
groupwareTests(sqliteProcessGroupwareHarness)
