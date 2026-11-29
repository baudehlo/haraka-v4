import { StoreError, type StoreErrorCode } from '@haraka/store'
import type { ResponseCode } from '../responses.ts'

const CODES: Readonly<Record<StoreErrorCode, ResponseCode['code'] | null>> = {
  STORE_NO_MAILBOX: 'NONEXISTENT',
  STORE_NO_MESSAGE: 'EXPUNGEISSUED',
  STORE_EXISTS: 'ALREADYEXISTS',
  STORE_OVER_QUOTA: 'OVERQUOTA',
  STORE_TOO_BIG: 'TOOBIG',
  STORE_NO_PERMISSION: 'NOPERM',
  STORE_IN_USE: 'INUSE',
  STORE_LIMIT: 'LIMIT',
  STORE_CANNOT: 'CANNOT',
  STORE_UIDVALIDITY: null,
  STORE_INVARIANT: 'SERVERBUG',
  STORE_UNAVAILABLE: 'UNAVAILABLE',
  STORE_CORRUPT: 'CORRUPTION',
  STORE_SCHEMA: 'SERVERBUG',
  BLOB_NOT_FOUND: 'CORRUPTION',
  BLOB_IO: 'UNAVAILABLE',
  SEARCH_UNAVAILABLE: 'UNAVAILABLE',
}

/** A store failure as the tagged NO it becomes (RFC 5530 codes; 08 §11 error policy). */
export function storeFailure(err: unknown): { code?: ResponseCode; text: string } | null {
  if (!(err instanceof StoreError)) return null
  const code = CODES[err.code]
  return { ...(code ? { code: { code } as ResponseCode } : {}), text: err.message }
}
