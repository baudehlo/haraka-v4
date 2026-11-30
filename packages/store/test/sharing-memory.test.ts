import { createMemoryShareIndex } from '@haraka/store'
import { shareIndexTests } from '../../../conformance/sharing/index-kit.ts'
import { matrixTests } from '../../../conformance/sharing/matrix-kit.ts'
import { memorySharingHarness } from '../../../conformance/sharing/world.ts'

matrixTests(memorySharingHarness)

shareIndexTests('memory', async () => ({ index: createMemoryShareIndex(), destroy: async () => {} }))
