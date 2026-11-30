import { after } from 'node:test'
import { createPostgresDriver } from '@haraka/store-postgres'
import { sharingRowsTests } from '../../../conformance/sharing/rows-kit.ts'
import { dropSchema, freshSchema, lazyPostgres } from '../../../conformance/store/postgres.ts'

const server = lazyPostgres()
after(() => server.stop())

sharingRowsTests('postgres', async () => {
  const url = await server.url()
  const schema = freshSchema()
  const driver = createPostgresDriver({ connectionString: url, schema })
  await driver.migrate()
  return {
    groupware: driver.groupware,
    async destroy() {
      await driver.groupware.deleteAccount('alice' as never)
      await driver.close()
      await dropSchema(url, schema)
    },
  }
})
