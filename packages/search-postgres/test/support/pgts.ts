import path from 'node:path'
import { docker } from '../../../../conformance/lib/docker.ts'
import { type PostgresServer, startPostgres } from '../../../../conformance/store/postgres.ts'

/** postgres:17 with pg_textsearch, built from docker/Dockerfile. */
export const PGTS_IMAGE = 'haraka-v4-s-search-pgts:local'
const CONTEXT = path.join(import.meta.dirname, '..', '..', 'docker')

export async function ensureImage(): Promise<void> {
  try {
    await docker(['image', 'inspect', PGTS_IMAGE])
  } catch {
    await docker(['build', '-t', PGTS_IMAGE, CONTEXT])
  }
}

/** Like `lazyPostgres`, on the pg_textsearch image, which it builds when missing. */
export function lazyPgts(): { url(): Promise<string>; stop(): Promise<void> } {
  let server: Promise<PostgresServer> | undefined
  return {
    async url() {
      server ??= ensureImage().then(() => startPostgres(PGTS_IMAGE))
      return (await server).url
    },
    stop: async () => (server ? (await server).stop() : undefined),
  }
}
