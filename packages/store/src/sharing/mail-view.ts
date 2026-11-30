import type { BlobId, Cancellable, MailboxId, Rights, Uid } from '@haraka/core'
import { hasAnyRight, hasRights, KNOWN_RIGHTS, normalizeRights, SUPPORTED_RIGHTS } from '@haraka/core'
import type { AccountStore, AppendInput } from '../account-store.ts'
import type { Change } from '../changes.ts'
import { StoreError } from '../errors.ts'
import { hasFlag } from '../flags.ts'
import type { AclEntry, Flag, FlagChange, MailboxInfo, MetadataEntry } from '../model.ts'
import { parentName } from '../names.ts'
import { uidSet, uidsOf } from '../uidset.ts'
import type { AccountSharingSettings, MailView, VisibleMailbox } from './contract.ts'
import type { Ctx, GrantTarget, Refusals, SharingCore } from './core.ts'

export const mailRefusals: Refusals = {
  hidden: (what) => new StoreError('STORE_NO_MAILBOX', `${what} does not exist`),
  denied: (what) => new StoreError('STORE_NO_PERMISSION', what),
  cannot: (what) => new StoreError('STORE_CANNOT', what),
  limit: (what) => new StoreError('STORE_LIMIT', what),
}

type RightsMap = Map<MailboxId, { info: MailboxInfo; rights: Rights }>

const ALL = { ranges: [[1, 0xffff_ffff]] } as const
const MESSAGE_CHANGES = new Set<string>(['append', 'flags', 'expunge'])

/** RFC 4314 §4: `s` sets \Seen, `t` \Deleted, `w` every other flag (the "shared flag rights"). */
export const mayFlag = (rights: Rights, flag: Flag): boolean => {
  const lower = flag.toLowerCase()
  return rights.includes(lower === '\\seen' ? 's' : lower === '\\deleted' ? 't' : 'w')
}

const isPrivate = (name: string) => /^\/private(\/|$)/i.test(name)

async function collect<T>(pages: AsyncIterable<readonly T[]>): Promise<T[]> {
  const out: T[] = []
  for await (const page of pages) out.push(...page)
  return out
}

/** One account's mail through the actor's rights (docs/s0-share/DESIGN.md §3); the owner's view checks nothing. */
export function mailView(
  core: SharingCore,
  ctx: Ctx,
  inner: AccountStore,
  settings: AccountSharingSettings,
  /** The owner's own store, for writes the actor makes as the system (ACLs it may not read itself). */
  system: () => Promise<AccountStore>,
): MailView {
  const refuse = mailRefusals
  const { isOwner } = ctx
  /** Blobs this view read, by a mailbox holding them; still checked against that mailbox's current rights. */
  const readBlobs = new Map<BlobId, MailboxId>()
  /** Per mailbox: the ACL as of the mailbox's `modseq`, which every ACL change moves. */
  const acls = new Map<MailboxId, { readonly modseq: bigint; readonly acl: readonly AclEntry[] }>()

  const rightsOf = async (mailbox: MailboxId, signal?: Cancellable): Promise<Rights> => {
    if (isOwner) return (await inner.mailboxes(signal)).some((m) => m.id === mailbox) ? SUPPORTED_RIGHTS.mailbox : ''
    await core.refresh(ctx, signal)
    try {
      return core.rights('mailbox', await inner.getAcl(mailbox, signal), ctx)
    } catch (err) {
      if (err instanceof StoreError && err.code === 'STORE_NO_MAILBOX') return ''
      throw err
    }
  }

  /** Every mailbox with the actor's rights; ACLs re-read only for mailboxes whose modseq moved. */
  const rightsMap = async (signal?: Cancellable): Promise<RightsMap> => {
    const out = new Map<MailboxId, { info: MailboxInfo; rights: Rights }>()
    await core.refresh(ctx, signal)
    for (const info of await inner.mailboxes(signal)) {
      let rights = SUPPORTED_RIGHTS.mailbox
      if (!isOwner) {
        let cached = acls.get(info.id)
        if (cached?.modseq !== info.modseq) {
          cached = { modseq: info.modseq, acl: await inner.getAcl(info.id, signal) }
          acls.set(info.id, cached)
        }
        rights = core.rights('mailbox', cached.acl, ctx)
      }
      out.set(info.id, { info, rights })
    }
    return out
  }

  /** A mailbox as the actor sees it: a parent it cannot list is skipped for the nearest listed ancestor, else none. */
  const visible = (map: RightsMap, info: MailboxInfo, rights: Rights): VisibleMailbox => {
    let p = info.parent
    while (p !== null && !(map.get(p) as { rights: Rights }).rights.includes('l'))
      p = (map.get(p) as { info: MailboxInfo }).info.parent
    return { ...info, parent: p, myRights: rights }
  }

  /** Rule 2: unknown answers as missing; known without the right is NOPERM. */
  const need = async (mailbox: MailboxId, letters: Rights, anyOf?: Rights, signal?: Cancellable): Promise<Rights> => {
    if (isOwner) return SUPPORTED_RIGHTS.mailbox
    const rights = await rightsOf(mailbox, signal)
    if (!hasAnyRight(rights, KNOWN_RIGHTS)) throw refuse.hidden(`mailbox ${mailbox}`)
    if (!hasRights(rights, letters) || (anyOf !== undefined && !hasAnyRight(rights, anyOf)))
      throw refuse.denied(`mailbox ${mailbox} needs ${letters}${anyOf ? ` and one of ${anyOf}` : ''}`)
    return rights
  }

  /** `p` alone does not make a mailbox known, so it is checked before the known-ness rule. */
  const needPost = async (mailbox: MailboxId, signal?: Cancellable) => {
    const rights = await rightsOf(mailbox, signal)
    if (rights.includes('p')) return rights
    return need(mailbox, 'p', undefined, signal)
  }

  const keepFlags = (rights: Rights, flags: readonly Flag[]) => flags.filter((f) => mayFlag(rights, f))

  const template = async (signal?: Cancellable) => {
    await core.refresh(ctx, signal)
    return core.template('mailbox', (await (await core.sharing(ctx.account, signal)).shares(signal)).shares, ctx)
  }

  /** CREATE and RENAME targets: `k` on the parent, or in the account template for a top-level name. */
  const needCreate = async (name: string, signal?: Cancellable) => {
    if (isOwner) return
    const parent = parentName(name)
    const existing = parent === null ? undefined : (await inner.mailboxes(signal)).find((m) => m.name === parent)
    const rights = existing ? await rightsOf(existing.id, signal) : await template(signal)
    if (rights.includes('k')) return
    // rule 2 for the account: an actor who knows nothing in it is told it does not exist
    const known =
      hasAnyRight(await template(signal), KNOWN_RIGHTS) ||
      [...(await rightsMap(signal)).values()].some((m) => hasAnyRight(m.rights, `${KNOWN_RIGHTS}p`))
    throw known ? refuse.denied(`creating ${name} needs k`) : refuse.hidden('the account')
  }

  const target = (store: AccountStore, mb: MailboxInfo, acl: readonly AclEntry[]): GrantTarget => ({
    kind: 'mailbox',
    object: mb.id,
    name: mb.name,
    acl,
    write: (entry) => store.setAcl(mb.id, entry),
    async subscribe(principal) {
      const theirs = await core.hooks.openFor(ctx.account, principal)
      try {
        await theirs.subscribe(mb.name, true)
      } finally {
        await theirs.close()
      }
    },
  })

  /** SH45 and SH11: new mailboxes copy their parent's ACL and every account template, parents (shorter names) first. */
  const inherit = async (before: readonly MailboxInfo[], signal?: Cancellable) => {
    const owner = await system()
    try {
      const known = new Set(before.map((m) => m.id))
      const { shares } = await (await core.sharing(ctx.account, signal)).shares(signal)
      const boxes = await owner.mailboxes(signal)
      for (const mb of boxes.filter((m) => !known.has(m.id)).sort((a, b) => a.name.length - b.name.length)) {
        const parent = mb.parent === null ? [] : await owner.getAcl(mb.parent, signal)
        const entries = new Map(parent.map((e) => [e.identifier, normalizeRights('mailbox', e.rights)]))
        for (const s of shares)
          if (s.rights.mailbox)
            entries.set(s.grantee, normalizeRights('mailbox', `${entries.get(s.grantee) ?? ''}${s.rights.mailbox}`))
        let acl: AclEntry[] = []
        for (const [identifier, rights] of entries) {
          await core.writeEntry(ctx, target(owner, mb, acl), identifier as never, rights, false, signal)
          acl = [...acl, { identifier, rights }]
        }
      }
    } finally {
      await owner.close()
    }
  }

  /** SH17: change-log entries of mailboxes the actor cannot read are dropped; ACL changes become updates. */
  const visibleChanges = async (changes: readonly Change[], signal?: Cancellable): Promise<Change[]> => {
    const map = await rightsMap(signal)
    const out: Change[] = []
    for (const c of changes) {
      const rights = c.mailbox === null ? 'l' : (map.get(c.mailbox)?.rights ?? '')
      const listed = rights.includes('l')
      switch (c.type) {
        case 'append':
        case 'flags':
        case 'expunge':
          if (rights.includes('r')) out.push(c)
          break
        case 'acl':
          out.push(
            listed
              ? { type: 'mailbox-update', modseq: c.modseq, mailbox: c.mailbox }
              : { type: 'mailbox-delete', modseq: c.modseq, mailbox: c.mailbox },
          )
          break
        case 'metadata':
          if (c.mailbox === null ? isPrivate(c.name) : listed) out.push(c)
          break
        default:
          if (listed || c.type === 'mailbox-delete') out.push(c)
      }
    }
    return out
  }

  const view: MailView = {
    account: ctx.account,
    actor: ctx.actor,
    owner: ctx.owner,
    isOwner,
    settings,
    async mailboxes(signal) {
      const map = await rightsMap(signal)
      return [...map.values()]
        .filter((m) => m.rights.includes('l'))
        .map(({ info, rights }) => visible(map, info, rights))
    },
    async find(name, signal) {
      const map = await rightsMap(signal)
      const found = [...map.values()].find((m) => m.info.name === name)
      return found && hasAnyRight(found.rights, KNOWN_RIGHTS) ? visible(map, found.info, found.rights) : null
    },
    async myRights(mailbox, signal) {
      const rights = await rightsOf(mailbox, signal)
      return hasAnyRight(rights, KNOWN_RIGHTS) ? rights : ''
    },
    async status(mailbox, signal) {
      await need(mailbox, 'r', undefined, signal)
      return inner.status(mailbox, signal)
    },
    async select(mailbox, opts, signal) {
      await need(mailbox, 'r', undefined, signal)
      return inner.select(mailbox, opts, signal)
    },
    async *fetchMeta(mailbox, uids, fields, opts, signal) {
      await need(mailbox, 'r', undefined, signal)
      for await (const page of inner.fetchMeta(mailbox, uids, fields, opts, signal)) {
        for (const m of page) if (m.blob) readBlobs.set(m.blob, mailbox)
        yield page
      }
    },
    async openPart(range, signal) {
      if (isOwner) return inner.openPart(range, signal)
      // J15: a blob is readable through a readable mailbox that holds it
      const via = readBlobs.get(range.blob)
      if (via === undefined || !(await rightsOf(via, signal)).includes('r')) {
        readBlobs.delete(range.blob)
        for (const [id, { rights }] of await rightsMap(signal)) {
          if (!rights.includes('r')) continue
          for (const m of await collect(inner.fetchMeta(id, ALL, ['blob'], {}, signal)))
            if (m.blob === range.blob) readBlobs.set(range.blob, id)
        }
        if (!readBlobs.has(range.blob)) throw new StoreError('BLOB_NOT_FOUND', `blob ${range.blob} is not readable`)
      }
      return inner.openPart(range, signal)
    },
    async resolvePart(ref, signal) {
      await need(ref.mailbox, 'r', undefined, signal)
      const range = await inner.resolvePart(ref, signal)
      readBlobs.set(range.blob, ref.mailbox)
      return range
    },
    async search(mailbox, query, signal) {
      await need(mailbox, 'r', undefined, signal)
      return inner.search(mailbox, query, signal)
    },
    async searchAccount(mailboxes, query, signal) {
      if (isOwner) return inner.searchAccount(mailboxes, query, signal)
      const map = await rightsMap(signal)
      const readable = (mailboxes ?? [...map.keys()]).filter((id) => map.get(id)?.rights.includes('r'))
      return readable.length ? inner.searchAccount(readable, query, signal) : []
    },
    async sort(mailbox, keys, query, signal) {
      await need(mailbox, 'r', undefined, signal)
      return inner.sort(mailbox, keys, query, signal)
    },
    async thread(mailbox, algorithm, query, signal) {
      await need(mailbox, 'r', undefined, signal)
      return inner.thread(mailbox, algorithm, query, signal)
    },
    blobWriter: (signal) => inner.blobWriter(signal),
    async postTarget(name, signal) {
      const mb = (await inner.mailboxes(signal)).find((m) => m.name === name)
      return mb && (await rightsOf(mb.id, signal)).includes('p') ? mb.id : null
    },
    async append(mailbox, messages, origin, signal) {
      // RFC 4314 `p`: delivery (Sieve fileinto) posts; every other append inserts
      const posting = origin.protocol === 'deliver' && !isOwner
      const rights = posting ? await needPost(mailbox, signal) : await need(mailbox, 'i', undefined, signal)
      const kept = messages.map((m) => ({ ...m, flags: keepFlags(rights, m.flags) }))
      return inner.append(mailbox, kept, origin, signal)
    },
    async replace(mailbox, old, message, origin, signal) {
      const rights = await need(mailbox, 'ite', undefined, signal)
      return inner.replace(mailbox, old, { ...message, flags: keepFlags(rights, message.flags) }, origin, signal)
    },
    async store(mailbox, uids, change, unchangedSince, origin, signal) {
      const rights = await need(mailbox, '', undefined, signal)
      if (isOwner || hasRights(rights, 'swt')) return inner.store(mailbox, uids, change, unchangedSince, origin, signal)
      const allowed = keepFlags(rights, change.flags)
      // rule 5: a STORE that may set none of its flags is refused; one that may set some keeps only those
      if (!hasAnyRight(rights, 'swt') || (change.flags.length > 0 && !allowed.length && change.op !== 'replace'))
        throw refuse.denied(`mailbox ${mailbox}: no flag of ${change.flags.join(' ')} may be set`)
      if (change.op !== 'replace')
        return inner.store(mailbox, uids, { op: change.op, flags: allowed }, unchangedSince, origin, signal)
      // replace only the flags the actor may set; the others stay as they are
      const current = await collect(inner.fetchMeta(mailbox, uids, ['flags'], {}, signal))
      const present = [...new Set(current.flatMap((m) => m.flags as Flag[]))]
      const remove = present.filter((f) => mayFlag(rights, f) && !hasFlag(change.flags, f))
      const results = []
      for (const part of [
        { op: 'add', flags: allowed },
        { op: 'remove', flags: remove },
      ] as FlagChange[])
        if (part.flags.length) results.push(await inner.store(mailbox, uids, part, unchangedSince, origin, signal))
      return {
        modified: uidSet(results.flatMap((r) => [...uidsOf(r.modified)])),
        failed: uidSet(results.flatMap((r) => [...uidsOf(r.failed)])),
      }
    },
    async copy(from, uids, to, move, origin, signal) {
      await need(from, move ? 'rte' : 'r', undefined, signal)
      const rights = await need(to, 'i', undefined, signal)
      const result = await inner.copy(from, uids, to, move, origin, signal)
      if (hasRights(rights, 'swt') || !result.mapping.length) return result
      // rule 5: copies keep only the flags the actor may set
      const copies = uidSet(result.mapping.map(([, u]) => u))
      const flags = (await collect(inner.fetchMeta(to, copies, ['flags'], {}, signal))).flatMap(
        (m) => m.flags as Flag[],
      )
      const drop = [...new Set(flags)].filter((f) => !mayFlag(rights, f))
      if (drop.length) await inner.store(to, copies, { op: 'remove', flags: drop }, null, origin, signal)
      return result
    },
    async expunge(mailbox, uids, origin, signal) {
      await need(mailbox, 'e', undefined, signal)
      return inner.expunge(mailbox, uids, origin, signal)
    },
    async createMailbox(name, opts, origin, signal) {
      await needCreate(name, signal)
      const before = await inner.mailboxes(signal)
      const created = await inner.createMailbox(name, opts, origin, signal)
      await inherit(before, signal)
      return created
    },
    async renameMailbox(mailbox, name, origin, signal) {
      await need(mailbox, 'x', undefined, signal)
      await needCreate(name, signal)
      const before = await inner.mailboxes(signal)
      const renamed = await inner.renameMailbox(mailbox, name, origin, signal)
      await inherit(before, signal)
      return renamed
    },
    async deleteMailbox(mailbox, origin, signal) {
      await need(mailbox, 'x', undefined, signal)
      await inner.deleteMailbox(mailbox, origin, signal)
      await core.forgetObject(ctx.account, 'mailbox', mailbox, signal)
    },
    async updateMailbox(mailbox, patch, origin, signal) {
      await need(mailbox, 'x', undefined, signal)
      return inner.updateMailbox(mailbox, patch, origin, signal)
    },
    async subscribe(name, subscribed, signal) {
      if (!isOwner && subscribed) {
        const mb = (await inner.mailboxes(signal)).find((m) => m.name === name)
        if (!mb) throw refuse.hidden(`mailbox ${name}`)
        await need(mb.id, 'l', undefined, signal)
      }
      await inner.subscribe(name, subscribed, signal)
      if (!isOwner) await core.hooks.recount(ctx.actor.principal, ctx.account, signal)
    },
    subscriptions: (signal) => inner.subscriptions(signal),
    async getAcl(mailbox, signal) {
      await need(mailbox, 'a', undefined, signal)
      return (await inner.getAcl(mailbox, signal)).map((e) => ({
        identifier: e.identifier,
        rights: normalizeRights('mailbox', e.rights),
      }))
    },
    async setAcl(mailbox, entry, signal) {
      const rights = await need(mailbox, 'a', undefined, signal)
      const mb = (await inner.mailboxes(signal)).find((m) => m.id === mailbox) as MailboxInfo
      const owner = await system()
      try {
        const acl = await owner.getAcl(mailbox, signal)
        await core.grant(ctx, target(owner, mb, acl), entry, rights, refuse, signal)
      } finally {
        await owner.close()
      }
    },
    async getMetadata(mailbox, names, opts, signal) {
      if (mailbox === null) {
        const entries = await inner.getMetadata(null, names, opts, signal)
        return isOwner ? entries : entries.filter((e) => isPrivate(e.name))
      }
      await need(mailbox, 'l', 'rswip', signal)
      return inner.getMetadata(mailbox, names, opts, signal)
    },
    async setMetadata(mailbox, entries, signal) {
      if (!isOwner) {
        const shared = entries.filter((e: MetadataEntry) => !isPrivate(e.name))
        if (mailbox === null) {
          if (shared.length) throw refuse.denied("another account's server metadata")
        } else await need(mailbox, shared.length ? 'lw' : 'l', 'rswip', signal)
      }
      return inner.setMetadata(mailbox, entries, signal)
    },
    quota: (signal) => inner.quota(signal),
    async changesSince(modseq, limit, signal) {
      const r = await inner.changesSince(modseq, limit, signal)
      if (isOwner || r.status === 'expired') return r
      return { ...r, changes: await visibleChanges(r.changes, signal) }
    },
    watch(set, listener, signal) {
      if (isOwner) return inner.watch(set, listener, signal)
      return inner.watch(
        set,
        (beacon) => {
          if (beacon.mailbox === null) return listener(beacon)
          // SH17: message changes need `r`, mailbox changes `l`; others are dropped
          const needed = beacon.types.some((t) => MESSAGE_CHANGES.has(t)) ? 'r' : 'l'
          void rightsOf(beacon.mailbox).then(
            (rights) => {
              if (rights.includes(needed)) listener(beacon)
            },
            () => listener(beacon),
          )
        },
        signal,
      )
    },
    async emailIds(mailbox, uids, signal) {
      await need(mailbox, 'r', undefined, signal)
      return inner.emailIds(mailbox, uids, signal)
    },
    async copyFrom(source, from, uids, to, move, origin, signal) {
      const rights = await need(to, 'i', undefined, signal)
      if (move) {
        const theirs = await source.myRights(from, signal)
        if (!hasAnyRight(theirs, KNOWN_RIGHTS)) throw refuse.hidden(`mailbox ${from}`)
        if (!hasRights(theirs, 'rte')) throw refuse.denied(`moving from ${from} needs te`)
      }
      const metas = await collect(source.fetchMeta(from, uids, ['blob', 'size', 'flags', 'internalDate'], {}, signal))
      if (!metas.length) {
        const status = await inner.status(to, signal)
        return { uidValidity: status.uidValidity, mapping: [], modseq: status.highestModseq }
      }
      const inputs: AppendInput[] = metas.map((m) => ({
        blob: { id: m.blob as BlobId, size: m.size as number, created: false },
        flags: keepFlags(rights, m.flags as Flag[]),
        internalDate: m.internalDate as number,
      }))
      const appended = await inner.append(to, inputs, origin, signal)
      if (move) {
        const moved = uidSet(metas.map((m) => m.uid))
        await source.store(from, moved, { op: 'add', flags: ['\\Deleted'] }, null, origin, signal)
        await source.expunge(from, moved, origin, signal)
      }
      return {
        uidValidity: appended.uidValidity,
        mapping: metas.map((m, i) => [m.uid, appended.uids[i] as Uid] as const),
        modseq: appended.modseq,
      }
    },
    close: () => inner.close(),
  }
  return view
}
