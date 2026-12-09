import type { AddressResolution, Principal } from '@haraka/auth'
import type { AccountId, PrincipalId } from '@haraka/core'
import { messageIndexer } from '@haraka/message-index'
import {
  createInProcessNotifier,
  createMemoryBlobStore,
  createMemoryDriver,
  createStoreService,
  type StoreService,
} from '@haraka/store'
import { listsArchiveHandler } from '../src/archive-http.ts'
import { listSettings, listSettingsDefaults, type ListSettings } from '../src/settings.ts'
import { listsPublicHandler } from '../src/web.ts'
import { LIST, openStore } from './support.ts'

const ARCHIVE: Principal = {
  id: 'p-archive' as PrincipalId,
  kind: 'shared',
  name: 'archive',
  tenant: null,
  account: 'archive' as AccountId,
  emails: ['archive@example.com'],
  displayName: null,
  disabled: false,
} as unknown as Principal

/**
 * A list with a public web archive (`settings` change it) on an in-memory store; `post` stores a raw message in the
 * archive mailbox, `get` asks the public handler.
 */
export async function archiveFixture(settings: Partial<Record<keyof ListSettings, unknown>> = {}) {
  const { db, store } = await openStore()
  await store.putSettings(
    listSettings(
      { owners: ['owner@example.com'], archive: 'archive@example.com', archiveAccess: 'public', ...settings },
      listSettingsDefaults(LIST.id),
    ),
  )
  const mail_: StoreService = createStoreService({
    driver: createMemoryDriver(),
    blobs: createMemoryBlobStore(),
    notifier: createInProcessNotifier(),
    indexer: messageIndexer,
  })
  await mail_.ensureAccount('archive' as AccountId)
  const directory = {
    async principal(id: PrincipalId) {
      return id === LIST.id ? LIST : null
    },
    async resolveAddress(address: string): Promise<AddressResolution> {
      if (address === 'team@example.com') return { type: 'list', list: LIST, members: ['alice@example.com'] }
      if (address === 'archive@example.com') return { type: 'principal', principal: ARCHIVE, detail: null }
      return { type: 'unknown' }
    },
  }
  const members = new Set(['alice@example.com', 'owner@example.com'])
  const viewers: (readonly string[] | null)[] = []
  let viewer: readonly string[] | null = null
  const archive = listsArchiveHandler({
    engine: { member: async (_list, addresses) => addresses.some((a) => members.has(a)) },
    store,
    directory,
    mail: mail_,
    viewer: async () => {
      viewers.push(viewer)
      return viewer
    },
  })
  const handler = listsPublicHandler({
    engine: {} as never,
    store,
    directory,
    url: 'https://mail.example.com',
    archive,
  })
  const get = async (path: string, headers: Record<string, string> = {}, method = 'GET') => {
    const res = await handler(
      new Request(`https://mail.example.com${path}`, { headers, method }),
      new AbortController().signal,
    )
    return { res, text: await res.text() }
  }
  const post = async (raw: string, date: number) => {
    const s = await mail_.open('archive' as AccountId)
    const inbox = (await s.mailboxes()).find((m) => m.name === 'INBOX')
    const writer = s.blobWriter()
    await writer.write(Buffer.from(raw.replace(/\r?\n/g, '\r\n')))
    const blob = await writer.commit()
    await s.append(inbox?.id as never, [{ blob, flags: [], internalDate: date }], {
      protocol: 'deliver',
      session: null,
    })
    await s.close()
  }
  return {
    get,
    handler: (request: Request) => handler(request, new AbortController().signal),
    post,
    store,
    setViewer: (v: readonly string[] | null) => {
      viewer = v
    },
    viewers,
    async close() {
      await mail_.close()
      await db.close()
    },
  }
}
