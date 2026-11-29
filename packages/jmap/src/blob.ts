import { createHash } from 'node:crypto'
import type { BlobId, Cancellable } from '@haraka/core'
import type { BlobWriteResult } from '@haraka/store'
import { type Args, isObject, optStrList, optUint, str } from './args.ts'
import type { JmapAccount } from './account.ts'
import type { MethodContext, MethodSpec } from './dispatch.ts'
import { MethodError, SetError } from './errors.ts'
import { CAP } from './protocol.ts'
import { type AccountResolver, SetResult } from './standard.ts'
import type { EmailRec } from './view.ts'
import { jmapParts, mimePart, readAll } from './mail/body.ts'
import { indexes } from './mail/email.ts'

/** RFC 8620 §6.1: uploads are kept at least an hour; the store's GC grace must not be shorter. */
export const UPLOAD_TTL_MS = 24 * 3_600_000

export interface ResolvedBlob {
  readonly id: string
  readonly size: number
  readonly type: string
  open(signal?: Cancellable): Promise<ReadableStream<Uint8Array>>
}

const emailByBlob = (account: JmapAccount, blob: string): EmailRec | undefined => {
  for (const rec of account.view.emails.values()) if (rec.blobId === blob) return rec
  return undefined
}

/**
 * The blob a client named, if this account may read it. Store blob ids are content hashes shared by every account,
 * so access is by reference: an upload of this account, a message of this account, or `<message blob>:<partId>`.
 */
export async function resolveBlob(
  account: JmapAccount,
  blobId: string,
  ctx: Pick<MethodContext, 'signal'>,
  now = Date.now(),
): Promise<ResolvedBlob | null> {
  const store = account.store
  const colon = blobId.indexOf(':')
  if (colon > 0) {
    const rec = emailByBlob(account, blobId.slice(0, colon))
    if (!rec) return null
    const index = (await indexes(account, [rec], ctx as MethodContext)).get(rec.id)
    const partId = blobId.slice(colon + 1)
    const part = index ? mimePart(index.root, partId) : null
    const jmap = index ? jmapParts(index.jmap.bodyStructure).get(partId) : undefined
    if (!index || !part || !jmap) return null
    return {
      id: blobId,
      size: jmap.size,
      type: jmap.type,
      open: (signal) =>
        store.openPart(
          {
            blob: index.blob,
            start: part.body.start,
            end: part.body.end,
            decode: true,
            encoding: part.transferEncoding,
          },
          signal,
        ),
    }
  }
  const upload = account.uploads.get(blobId)
  if (upload && upload.expires < now) account.uploads.delete(blobId)
  const size = upload && upload.expires >= now ? upload.size : emailByBlob(account, blobId)?.size
  if (size === undefined) return null
  return {
    id: blobId,
    size,
    type: upload?.type ?? 'message/rfc822',
    open: (signal) => store.openPart({ blob: blobId as BlobId, start: 0, end: size }, signal),
  }
}

export async function blobBytes(account: JmapAccount, blobId: string, ctx: Pick<MethodContext, 'signal'>) {
  const blob = await resolveBlob(account, blobId, ctx)
  return blob ? new Uint8Array(await readAll(await blob.open(ctx.signal))) : null
}

export class UploadTooLarge extends Error {}

/** Streams bytes into the store's blob writer and registers the upload with the account. */
export async function storeUpload(
  account: JmapAccount,
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  type: string,
  maxSize: number,
  signal?: Cancellable,
  now = Date.now(),
): Promise<BlobWriteResult> {
  const writer = account.store.blobWriter(signal)
  let size = 0
  try {
    for await (const chunk of body) {
      size += chunk.length
      if (size > maxSize) throw new UploadTooLarge(`upload is over ${maxSize} bytes`)
      await writer.write(chunk)
    }
  } catch (err) {
    await writer.abort()
    throw err
  }
  const result = await writer.commit(signal)
  account.uploads.set(result.id, { size: result.size, type, expires: now + UPLOAD_TTL_MS })
  return result
}

type DataSource = { readonly 'data:asText'?: string; readonly 'data:asBase64'?: string; readonly blobId?: string }

/** RFC 9404 Blob/upload, Blob/get, Blob/lookup. */
export function blobMethods(
  resolve: AccountResolver,
  limits: { readonly maxSizeUpload: number },
): [string, MethodSpec][] {
  const synced = async (ctx: MethodContext, args: Args) => {
    const account = await resolve(ctx, str(args, 'accountId'))
    await account.view.sync(ctx.signal)
    return account
  }

  async function upload(args: Args, ctx: MethodContext) {
    const account = await synced(ctx, args)
    const create = args.create
    if (!isObject(create)) throw new MethodError('invalidArguments', 'create must be an object')
    const result = new SetResult()
    for (const [cid, obj] of Object.entries(create)) {
      await result.each('create', cid, ctx, async () => {
        if (!isObject(obj) || !Array.isArray(obj.data)) throw new SetError('invalidProperties', 'data must be a list')
        const chunks: Uint8Array[] = []
        for (const item of obj.data as DataSource[]) {
          if (!isObject(item)) throw new SetError('invalidProperties', 'bad data source')
          if (typeof item['data:asText'] === 'string') chunks.push(Buffer.from(item['data:asText']))
          else if (typeof item['data:asBase64'] === 'string') chunks.push(Buffer.from(item['data:asBase64'], 'base64'))
          else if (typeof item.blobId === 'string') {
            const id = ctx.resolveId(item.blobId) ?? item.blobId
            const bytes = await blobBytes(account, id, ctx)
            if (!bytes) throw new SetError('blobNotFound', `blob ${id} not found`, { notFound: [id] })
            const offset = Number((item as { offset?: number }).offset ?? 0)
            const length = (item as { length?: number }).length
            if (offset > bytes.length || (length !== undefined && offset + length > bytes.length))
              throw new SetError('invalidProperties', 'range outside the blob')
            chunks.push(bytes.subarray(offset, length === undefined ? undefined : offset + length))
          } else throw new SetError('invalidProperties', 'a data source needs data:asText, data:asBase64 or blobId')
        }
        const type = typeof obj.type === 'string' ? obj.type : 'application/octet-stream'
        let made: BlobWriteResult
        try {
          made = await storeUpload(account, chunks, type, limits.maxSizeUpload, ctx.signal)
        } catch (err) {
          if (err instanceof UploadTooLarge) throw new SetError('tooLarge', err.message)
          throw err
        }
        ctx.createdIds.set(cid, made.id)
        result.created[cid] = { id: made.id, type, size: made.size }
      })
    }
    const out = result.toJSON(account.id, '', '')
    return { accountId: account.id, created: out.created, notCreated: out.notCreated }
  }

  async function get(args: Args, ctx: MethodContext) {
    const account = await synced(ctx, args)
    const ids = optStrList(args, 'ids')
    if (!ids) throw new MethodError('invalidArguments', 'ids must be given')
    if (ids.length > ctx.limits.maxObjectsInGet) throw new MethodError('requestTooLarge')
    const properties = optStrList(args, 'properties') ?? ['data', 'size']
    const offset = optUint(args, 'offset') ?? 0
    const length = optUint(args, 'length')
    const list: Record<string, unknown>[] = []
    const notFound: string[] = []
    for (const raw of ids) {
      const id = ctx.resolveId(raw) ?? raw
      const bytes = await blobBytes(account, id, ctx)
      if (!bytes) {
        notFound.push(raw)
        continue
      }
      const o: Record<string, unknown> = { id }
      const slice = bytes.subarray(offset, length === null ? undefined : offset + length)
      const truncated = offset + (length ?? 0) > bytes.length || offset > bytes.length
      for (const p of properties) {
        if (p === 'size') o.size = bytes.length
        else if (p === 'data:asText' || p === 'data') {
          try {
            o[p] = new TextDecoder('utf-8', { fatal: true }).decode(slice)
          } catch {
            if (p === 'data') o['data:asBase64'] = Buffer.from(slice).toString('base64')
            else o.isEncodingProblem = true
            if (p === 'data:asText') o[p] = null
          }
        } else if (p === 'data:asBase64') o[p] = Buffer.from(slice).toString('base64')
        else if (p.startsWith('digest:')) {
          const algo = p.slice(7)
          if (algo !== 'sha' && algo !== 'sha-256') throw new MethodError('invalidArguments', `unknown digest ${algo}`)
          o[p] = createHash(algo === 'sha' ? 'sha1' : 'sha256')
            .update(slice)
            .digest('base64')
        } else throw new MethodError('invalidArguments', `unknown property ${p}`)
      }
      if (truncated) o.isTruncated = true
      list.push(o)
    }
    return { accountId: account.id, list, notFound }
  }

  async function lookup(args: Args, ctx: MethodContext) {
    const account = await synced(ctx, args)
    const typeNames = optStrList(args, 'typeNames') ?? []
    for (const t of typeNames)
      if (!['Email', 'Thread', 'Mailbox'].includes(t)) throw new MethodError('unknownDataType', `cannot look up ${t}`)
    const ids = optStrList(args, 'ids') ?? []
    const list: Record<string, unknown>[] = []
    const notFound: string[] = []
    for (const raw of ids) {
      const id = ctx.resolveId(raw) ?? raw
      const base = id.includes(':') ? id.slice(0, id.indexOf(':')) : id
      const recs = [...account.view.emails.values()].filter((r) => r.blobId === base)
      if (!recs.length && !(await resolveBlob(account, id, ctx))) {
        notFound.push(raw)
        continue
      }
      const matchedIds: Record<string, string[]> = {}
      for (const t of typeNames)
        matchedIds[t] =
          t === 'Email'
            ? recs.map((r) => r.id)
            : t === 'Thread'
              ? [...new Set(recs.map((r) => r.threadId))]
              : [...new Set(recs.flatMap((r) => r.copies.map((c) => c.mailbox)))]
      list.push({ id, matchedIds })
    }
    return { accountId: account.id, list, notFound }
  }

  return [
    ['Blob/upload', { capability: CAP.blob, handler: upload }],
    ['Blob/get', { capability: CAP.blob, handler: get }],
    ['Blob/lookup', { capability: CAP.blob, handler: lookup }],
  ]
}
