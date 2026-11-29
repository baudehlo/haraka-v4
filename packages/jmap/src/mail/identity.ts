import { JmapAccount, newObjectId } from '../account.ts'
import type { Args } from '../args.ts'
import type { MethodContext, MethodSpec } from '../dispatch.ts'
import { invalidProperties, SetError } from '../errors.ts'
import { objectChanges, objectGet, visible } from '../objects.ts'
import { CAP } from '../protocol.ts'
import { type AccountResolver, applyPatch, checkState, SetResult, setArgs } from '../standard.ts'

export const IDENTITY_PROPERTIES = [
  'id',
  'name',
  'email',
  'replyTo',
  'bcc',
  'textSignature',
  'htmlSignature',
  'mayDelete',
]

/** May the account's owner send as `email`? Exact address, or `*@domain` granted in the directory. */
export function maySendAs(account: JmapAccount, email: string): boolean {
  const lower = email.toLowerCase()
  return account.owner.emails.some((e) => {
    const allowed = e.toLowerCase()
    return allowed === lower || (allowed.startsWith('*@') && lower.endsWith(allowed.slice(1)))
  })
}

const addresses = (v: unknown, property: string) => {
  if (v === null || v === undefined) return null
  if (!Array.isArray(v) || !v.every((a) => typeof a?.email === 'string')) throw invalidProperties([property])
  return v.map((a) => ({ name: typeof a.name === 'string' ? a.name : null, email: a.email as string }))
}

function identity(obj: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const str = (p: string) => {
    const v = obj[p] ?? ''
    if (typeof v !== 'string') throw invalidProperties([p])
    return v
  }
  return {
    name: str('name'),
    email: str('email'),
    replyTo: addresses(obj.replyTo, 'replyTo'),
    bcc: addresses(obj.bcc, 'bcc'),
    textSignature: str('textSignature'),
    htmlSignature: str('htmlSignature'),
    mayDelete: true,
  }
}

/** One identity per directory address the first time the account is read; those cannot be deleted. */
function seed(account: JmapAccount) {
  const out = new Map<string, Record<string, unknown>>()
  for (const email of account.owner.emails.filter((e) => !e.startsWith('*@'))) {
    out.set(newObjectId('i'), { ...identity({ name: account.owner.name, email }), mayDelete: false })
  }
  return out
}

export function identityMethods(resolve: AccountResolver): [string, MethodSpec][] {
  const get = objectGet('Identity', resolve, IDENTITY_PROPERTIES, seed)

  async function set(args: Args, ctx: MethodContext) {
    const { account, ifInState, create, update, destroy } = await setArgs(args, ctx, resolve)
    if (!(await account.objects('Identity', ctx.signal)).size) await get({ accountId: account.id }, ctx)
    const before = await account.objects('Identity', ctx.signal)
    const oldState = JmapAccount.state(before)
    checkState(ifInState, oldState)
    const result = new SetResult()
    const created = new Map<string, string>()
    await account.updateObjects(
      'Identity',
      async (live) => {
        const out = new Map<string, Record<string, unknown> | null>()
        for (const [cid, obj] of Object.entries(create))
          await result.each('create', cid, ctx, async () => {
            for (const p of Object.keys(obj))
              if (!IDENTITY_PROPERTIES.includes(p) || p === 'id' || p === 'mayDelete') throw invalidProperties([p])
            const value = identity(obj)
            if (!maySendAs(account, value.email as string)) throw new SetError('forbiddenFrom', 'not your address')
            const id = newObjectId('i')
            out.set(id, value)
            created.set(cid, id)
            result.created[cid] = { id, mayDelete: true }
          })
        for (const [rawId, patch] of Object.entries(update))
          await result.each('update', rawId, ctx, async () => {
            const id = ctx.resolveId(rawId) ?? rawId
            const current = live.get(id)
            if (!current) throw new SetError('notFound')
            if ('email' in patch && patch.email !== current.email) throw invalidProperties(['email'], 'immutable')
            if ('id' in patch || 'mayDelete' in patch)
              throw invalidProperties(['id', 'mayDelete'].filter((p) => p in patch))
            const next = applyPatch(visible(current), patch)
            out.set(id, { ...identity(next), mayDelete: current.mayDelete })
            result.updated[rawId] = null
          })
        for (const rawId of destroy)
          await result.each('destroy', rawId, ctx, async () => {
            const id = ctx.resolveId(rawId) ?? rawId
            const current = live.get(id)
            if (!current) throw new SetError('notFound')
            if (current.mayDelete === false) throw new SetError('forbidden', 'this identity comes from the directory')
            out.set(id, null)
            result.destroyed.push(rawId)
          })
        return out
      },
      ctx.signal,
    )
    for (const [cid, id] of created) ctx.createdIds.set(cid, id)
    const after = await account.objects('Identity', ctx.signal)
    return result.toJSON(account.id, oldState, JmapAccount.state(after))
  }

  return [
    ['Identity/get', { capability: CAP.submission, handler: get }],
    ['Identity/changes', { capability: CAP.submission, handler: objectChanges('Identity', resolve) }],
    ['Identity/set', { capability: CAP.submission, handler: set }],
  ]
}
