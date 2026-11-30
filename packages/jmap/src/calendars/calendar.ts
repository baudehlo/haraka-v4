import { randomUUID } from 'node:crypto'
import type { Collection, CollectionId, CollectionPatch } from '@haraka/groupware'
import { type Args, isObject, optBool, optStr, str } from '../args.ts'
import { setDefault } from '../contacts.ts'
import type { MethodContext, MethodSpec } from '../dispatch.ts'
import { invalidProperties, SetError } from '../errors.ts'
import {
  type AccountResolver,
  applyPatch,
  changesArgs,
  checkState,
  getArgs,
  patchedProperties,
  pick,
  SetResult,
  setArgs,
} from '../standard.ts'
import { CALENDARS } from './events.ts'
import { type Groupware, gwChanges, gwState, gwTry, visibleCollections } from './gw.ts'
import { isZone } from './time.ts'

export const CALENDAR_PROPERTIES = [
  'id',
  'name',
  'description',
  'color',
  'sortOrder',
  'isSubscribed',
  'isVisible',
  'isDefault',
  'includeInAvailability',
  'defaultAlertsWithTime',
  'defaultAlertsWithoutTime',
  'timeZone',
  'shareWith',
  'myRights',
]

/** The owner's rights (draft-35 §4); sharing (RFC 9670) is not offered, so `mayShare` is false. */
const OWNER_RIGHTS = {
  mayReadFreeBusy: true,
  mayReadItems: true,
  mayWriteAll: true,
  mayWriteOwn: true,
  mayUpdatePrivate: true,
  mayRSVP: true,
  mayShare: false,
  mayDelete: true,
}

export function calendarOf(c: Collection): Record<string, unknown> {
  return {
    id: c.id,
    name: c.displayName,
    description: c.description,
    color: c.color,
    sortOrder: c.sortOrder,
    isSubscribed: c.isSubscribed,
    isVisible: c.isVisible,
    isDefault: c.role === 'default',
    includeInAvailability: c.includeInAvailability,
    defaultAlertsWithTime: c.defaultAlertsWithTime,
    defaultAlertsWithoutTime: c.defaultAlertsWithoutTime,
    timeZone: c.timeZone,
    shareWith: null,
    myRights: OWNER_RIGHTS,
  }
}

/** CSS Color Module 3: a colour name or `#rgb`/`#rrggbb` (draft-35 §4 `color`). */
const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]+)$/i
const AVAILABILITY = ['all', 'attending', 'none']
const SERVER_SET = ['id', 'isDefault', 'myRights']

/** Default alerts: a map of Alerts, never with an AbsoluteTrigger (draft-35 §4). */
const isDefaultAlerts = (v: unknown) =>
  v === null ||
  (isObject(v) &&
    Object.values(v).every((a) => isObject(a) && isObject(a.trigger) && a.trigger['@type'] !== 'AbsoluteTrigger'))

/** The validated Calendar properties a client may set, as a store patch. */
function calendarPatch(o: Readonly<Record<string, unknown>>): CollectionPatch & { displayName: string } {
  const bad: string[] = []
  if (typeof o.name !== 'string' || !o.name || Buffer.byteLength(o.name) > 255) bad.push('name')
  if (o.description !== undefined && o.description !== null && typeof o.description !== 'string')
    bad.push('description')
  if (o.color !== undefined && o.color !== null && (typeof o.color !== 'string' || !COLOR.test(o.color)))
    bad.push('color')
  const sortOrder = o.sortOrder ?? 0
  if (!Number.isSafeInteger(sortOrder) || (sortOrder as number) < 0 || (sortOrder as number) >= 2 ** 31)
    bad.push('sortOrder')
  for (const b of ['isSubscribed', 'isVisible']) if (o[b] !== undefined && typeof o[b] !== 'boolean') bad.push(b)
  if (o.includeInAvailability !== undefined && !AVAILABILITY.includes(o.includeInAvailability as string))
    bad.push('includeInAvailability')
  for (const k of ['defaultAlertsWithTime', 'defaultAlertsWithoutTime'])
    if (o[k] !== undefined && !isDefaultAlerts(o[k])) bad.push(k)
  if (o.timeZone !== undefined && o.timeZone !== null && !isZone(o.timeZone)) bad.push('timeZone')
  if (o.shareWith !== undefined && o.shareWith !== null) bad.push('shareWith')
  for (const k of Object.keys(o)) if (!CALENDAR_PROPERTIES.includes(k)) bad.push(k)
  if (bad.length) throw invalidProperties(bad)
  return {
    displayName: o.name as string,
    description: (o.description as string | null | undefined) ?? null,
    color: (o.color as string | null | undefined) ?? null,
    sortOrder: sortOrder as number,
    isSubscribed: (o.isSubscribed as boolean | undefined) ?? true,
    isVisible: (o.isVisible as boolean | undefined) ?? true,
    includeInAvailability: (o.includeInAvailability as Collection['includeInAvailability'] | undefined) ?? 'all',
    defaultAlertsWithTime: (o.defaultAlertsWithTime as Collection['defaultAlertsWithTime'] | undefined) ?? null,
    defaultAlertsWithoutTime:
      (o.defaultAlertsWithoutTime as Collection['defaultAlertsWithoutTime'] | undefined) ?? null,
    timeZone: (o.timeZone as string | null | undefined) ?? null,
  }
}

export function calendarMethodsOf(resolve: AccountResolver, gw: Groupware): [string, MethodSpec][] {
  async function get(args: Args, ctx: MethodContext) {
    const { account, ids, properties } = await getArgs(args, ctx, resolve, {
      allowAll: true,
      properties: CALENDAR_PROPERTIES,
    })
    const store = await gw.store(account, ctx.signal)
    const state = gwState(await store.token(ctx.signal))
    const all = new Map((await visibleCollections(store, 'calendar', ctx.signal)).map((c) => [c.id as string, c]))
    const list: Record<string, unknown>[] = []
    const notFound: string[] = []
    for (const id of ids ?? all.keys()) {
      const c = all.get(id)
      if (c) list.push(pick(calendarOf(c), properties))
      else notFound.push(id)
    }
    return { accountId: account.id, state, list, notFound }
  }

  async function changes(args: Args, ctx: MethodContext) {
    const { account, maxChanges } = await changesArgs(args, ctx, resolve)
    const store = await gw.store(account, ctx.signal)
    const r = await gwChanges(store, 'calendar', 'collections', str(args, 'sinceState'), maxChanges, ctx.signal)
    return { accountId: account.id, ...r }
  }

  async function set(args: Args, ctx: MethodContext) {
    const { account, ifInState, create, update, destroy } = await setArgs(args, ctx, resolve)
    const store = await gw.store(account, ctx.signal)
    const oldState = gwState(await store.token(ctx.signal))
    checkState(ifInState, oldState)
    const origin = gw.origin(ctx)
    const result = new SetResult()
    const removeEvents = optBool(args, 'onDestroyRemoveEvents', false)
    const calendars = new Map((await visibleCollections(store, 'calendar', ctx.signal)).map((c) => [c.id as string, c]))
    for (const [cid, obj] of Object.entries(create))
      await result.each('create', cid, ctx, async () => {
        for (const p of SERVER_SET) if (p in obj) throw invalidProperties([p], 'server-set')
        const { displayName, timeZone, description, color, sortOrder, includeInAvailability, ...rest } =
          calendarPatch(obj)
        const made = await gwTry(async () => {
          const c = await store.createCollection(
            {
              kind: 'calendar',
              name: randomUUID(),
              displayName,
              description,
              color,
              sortOrder,
              timeZone,
              includeInAvailability,
              components: ['VEVENT', 'VTODO'],
            },
            origin,
            ctx.signal,
          )
          return store.updateCollection(c.id, rest, origin, ctx.signal)
        })
        calendars.set(made.id, made)
        ctx.createdIds.set(cid, made.id)
        const { name: _n, ...serverSet } = calendarOf(made)
        result.created[cid] = serverSet
      })
    for (const [rawId, patch] of Object.entries(update))
      await result.each('update', rawId, ctx, async () => {
        const id = ctx.resolveId(rawId)
        const current = calendars.get(id)
        if (!current) throw new SetError('notFound')
        const before = calendarOf(current)
        const ro = patchedProperties(patch).filter(
          (p) => SERVER_SET.includes(p) && JSON.stringify(applyPatch(before, patch)[p]) !== JSON.stringify(before[p]),
        )
        if (ro.length) throw invalidProperties(ro, 'server-set')
        const { id: _id, isDefault: _d, myRights: _r, ...rest } = applyPatch(before, patch)
        const next = await gwTry(() =>
          store.updateCollection(id as CollectionId, calendarPatch(rest), origin, ctx.signal),
        )
        calendars.set(id, next)
        result.updated[rawId] = null
      })
    for (const rawId of destroy)
      await result.each('destroy', rawId, ctx, async () => {
        const id = ctx.resolveId(rawId)
        const current = calendars.get(id)
        if (!current) throw new SetError('notFound')
        if (current.role === 'default') throw new SetError('forbidden', 'the default calendar cannot be destroyed')
        if (!removeEvents)
          for await (const page of store.get(current.id, null, {}, ctx.signal))
            if (page.length) throw new SetError('calendarHasEvent')
        await gwTry(() => store.deleteCollection(current.id, origin, ctx.signal))
        calendars.delete(id)
        result.destroyed.push(rawId)
      })
    await setDefault(store, calendars, result, optStr(args, 'onSuccessSetIsDefault'), ctx, origin)
    return result.toJSON(account.id, oldState, gwState(await store.token(ctx.signal)))
  }

  return [
    ['Calendar/get', { capability: CALENDARS, handler: get }],
    ['Calendar/changes', { capability: CALENDARS, handler: changes }],
    ['Calendar/set', { capability: CALENDARS, handler: set }],
  ]
}
