import { JmapError, type JmapClient } from '../jmap/client.ts'
import {
  CAPABILITY,
  type GetResponse,
  type Id,
  type Identity,
  type SetResponse,
  type VacationResponse,
} from '../jmap/types.ts'

export type IdentityPatch = Partial<Pick<Identity, 'name' | 'replyTo' | 'bcc' | 'textSignature' | 'htmlSignature'>>

function check(res: SetResponse<unknown>, id: Id): void {
  const err = res.notUpdated?.[id] ?? res.notCreated?.[id]
  if (err !== undefined) throw new JmapError(err.type, err.description ?? err.type)
}

export async function updateIdentity(client: JmapClient, id: Id, patch: IdentityPatch): Promise<void> {
  check(await client.call<SetResponse<Identity>>('Identity/set', { update: { [id]: patch } }), id)
}

export function supportsVacation(client: JmapClient): boolean {
  return client.hasCapability(CAPABILITY.vacation)
}

export async function getVacation(client: JmapClient): Promise<VacationResponse> {
  const res = await client.call<GetResponse<VacationResponse>>('VacationResponse/get', { ids: ['singleton'] })
  const v = res.list[0]
  if (v === undefined) throw new JmapError('notFound', 'The server has no VacationResponse')
  return v
}

export type VacationPatch = Partial<Omit<VacationResponse, 'id'>>

export async function setVacation(client: JmapClient, patch: VacationPatch): Promise<void> {
  check(
    await client.call<SetResponse<VacationResponse>>('VacationResponse/set', { update: { singleton: patch } }),
    'singleton',
  )
}

/** `<input type="datetime-local">` value ↔ UTCDate. */
export function toUtcDate(local: string): string | null {
  if (local === '') return null
  const d = new Date(local)
  return Number.isNaN(d.getTime()) ? null : `${d.toISOString().slice(0, 19)}Z`
}

export function fromUtcDate(utc: string | null, tzOffsetMinutes = new Date().getTimezoneOffset()): string {
  if (utc === null) return ''
  const d = new Date(Date.parse(utc) - tzOffsetMinutes * 60_000)
  return d.toISOString().slice(0, 16)
}
