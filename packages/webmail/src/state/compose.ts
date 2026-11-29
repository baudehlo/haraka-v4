import {
  type Draft,
  type DraftAttachment,
  draftEmail,
  invalidAddresses,
  isDraftEmpty,
  recipients,
  signatureBlock,
} from '../compose.ts'
import { JmapError } from '../jmap/client.ts'
import type { Email, Id, Identity, SetResponse } from '../jmap/types.ts'
import { errorText, type MailModel } from './mail.ts'
import { Store } from './store.ts'

export interface Timers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

export type ComposeStatus = 'editing' | 'scheduled' | 'sending' | 'sent' | 'closed'

export interface ComposeState {
  readonly draft: Draft
  /** The saved draft Email; each save replaces it, since an Email is immutable (RFC 8621 §4). */
  readonly savedId: Id | null
  readonly status: ComposeStatus
  readonly dirty: boolean
  readonly saving: boolean
  readonly uploads: number
  readonly error: string | null
  /** When a scheduled send goes out (ms since epoch); the undo window. */
  readonly sendAt: number | null
}

export interface ComposeOptions {
  readonly savedId?: Id | null
  readonly autosaveMs?: number
  /** The undo-send window; 0 sends at once. */
  readonly undoSendMs?: number
  readonly timers?: Timers
  readonly now?: () => number
}

/**
 * One compose window: autosaved drafts, attachments, send with an undo window. The undo window is held in the
 * client: the draft is saved before the window opens, so closing the tab leaves it in Drafts and nothing is sent.
 */
export class ComposeController {
  readonly store: Store<ComposeState>
  readonly #model: MailModel
  readonly #timers: Timers
  readonly #autosaveMs: number
  readonly #undoSendMs: number
  readonly #now: () => number
  #autosave: unknown
  #sendTimer: unknown
  #saving: Promise<void> | undefined
  #saveAgain = false

  constructor(model: MailModel, draft: Draft, opts: ComposeOptions = {}) {
    this.#model = model
    this.#timers = opts.timers ?? realTimers
    this.#autosaveMs = opts.autosaveMs ?? 2000
    this.#undoSendMs = opts.undoSendMs ?? 10_000
    this.#now = opts.now ?? Date.now
    const identityId = draft.identityId ?? model.state.identities[0]?.id ?? null
    this.store = new Store<ComposeState>({
      draft: { ...draft, identityId },
      savedId: opts.savedId ?? null,
      status: 'editing',
      dirty: false,
      saving: false,
      uploads: 0,
      error: null,
      sendAt: null,
    })
  }

  get state(): ComposeState {
    return this.store.get()
  }

  identity(): Identity | undefined {
    return this.#model.state.identities.find((i) => i.id === this.state.draft.identityId)
  }

  update(patch: Partial<Draft>): void {
    if (this.state.status !== 'editing') return
    const old = this.identity()
    let next = { ...this.state.draft, ...patch }
    // Switching identity swaps the signature when the old one is still unedited at the end of the body.
    if (patch.identityId !== undefined && patch.identityId !== old?.id) {
      const oldSig = signatureBlock(old)
      const newSig = signatureBlock(this.#model.state.identities.find((i) => i.id === patch.identityId))
      if (oldSig && next.body.endsWith(oldSig)) next = { ...next, body: next.body.slice(0, -oldSig.length) + newSig }
      else if (!oldSig && newSig) next = { ...next, body: next.body + newSig }
    }
    this.store.set({ draft: next, dirty: true, error: null })
    this.#scheduleSave()
  }

  #scheduleSave(): void {
    this.#timers.clear(this.#autosave)
    this.#autosave = this.#timers.set(() => {
      this.save().catch(() => {})
    }, this.#autosaveMs)
  }

  /** Saves the draft; one save runs at a time, and a change made meanwhile is saved after it. */
  async save(): Promise<void> {
    this.#timers.clear(this.#autosave)
    if (this.#saving !== undefined) {
      this.#saveAgain = true
      return this.#saving
    }
    this.#saving = this.#save().finally(() => {
      this.#saving = undefined
    })
    await this.#saving
    if (this.#saveAgain) {
      this.#saveAgain = false
      await this.save()
    }
  }

  async #save(): Promise<void> {
    const drafts = this.#model.mailbox('drafts')
    if (drafts === undefined) {
      this.store.set({ error: 'There is no Drafts folder' })
      throw new JmapError('noDrafts', 'There is no Drafts folder')
    }
    const { draft, savedId } = this.state
    this.store.set({ saving: true, dirty: false })
    try {
      const res = await this.#model.client.call<SetResponse<Email>>('Email/set', {
        create: { draft: draftEmail(draft, this.identity(), drafts.id) },
        ...(savedId === null ? {} : { destroy: [savedId] }),
      })
      const created = res.created?.draft
      if (created === undefined || created === null) {
        const err = res.notCreated?.draft
        throw new JmapError(err?.type ?? 'serverFail', err?.description ?? 'The draft was not saved')
      }
      this.store.set({ savedId: created.id, saving: false })
    } catch (err) {
      this.store.set({ saving: false, dirty: true, error: errorText(err) })
      throw err
    }
  }

  async attach(file: Blob, name: string): Promise<void> {
    this.store.set((s) => ({ uploads: s.uploads + 1, error: null }))
    try {
      const up = await this.#model.client.upload(file)
      const att: DraftAttachment = {
        blobId: up.blobId,
        type: up.type || file.type || 'application/octet-stream',
        name,
        size: up.size,
      }
      this.store.set((s) => ({ uploads: s.uploads - 1 }))
      this.update({ attachments: [...this.state.draft.attachments, att] })
    } catch (err) {
      this.store.set((s) => ({ uploads: s.uploads - 1, error: `Could not attach ${name}: ${errorText(err)}` }))
    }
  }

  removeAttachment(blobId: Id): void {
    this.update({ attachments: this.state.draft.attachments.filter((a) => a.blobId !== blobId) })
  }

  /** Why the draft cannot be sent, or `null`. */
  problem(): string | null {
    const d = this.state.draft
    if (this.identity() === undefined) return 'No identity to send from'
    if (recipients(d).length === 0) return 'Add at least one recipient'
    const bad = [...invalidAddresses(d.to), ...invalidAddresses(d.cc), ...invalidAddresses(d.bcc)]
    if (bad.length) return `Not an email address: ${bad.join(', ')}`
    if (this.state.uploads > 0) return 'Wait for the attachments to upload'
    return null
  }

  /** Saves, then sends after the undo window. Returns false when the draft cannot be sent. */
  async send(): Promise<boolean> {
    const problem = this.problem()
    if (problem !== null) {
      this.store.set({ error: problem })
      return false
    }
    try {
      await this.save()
    } catch {
      return false
    }
    if (this.#undoSendMs === 0) return this.#submit()
    this.store.set({ status: 'scheduled', sendAt: this.#now() + this.#undoSendMs })
    this.#sendTimer = this.#timers.set(() => {
      this.#submit().catch(() => {})
    }, this.#undoSendMs)
    return true
  }

  undoSend(): void {
    if (this.state.status !== 'scheduled') return
    this.#timers.clear(this.#sendTimer)
    this.store.set({ status: 'editing', sendAt: null })
  }

  async #submit(): Promise<boolean> {
    const { draft, savedId } = this.state
    const identity = this.identity() as Identity
    const drafts = this.#model.mailbox('drafts')?.id
    const sent = this.#model.mailbox('sent')?.id
    this.store.set({ status: 'sending', sendAt: null })
    const onSuccess: Record<string, unknown> = { 'keywords/$draft': null }
    if (drafts !== undefined && sent !== undefined) {
      onSuccess[`mailboxIds/${drafts}`] = null
      onSuccess[`mailboxIds/${sent}`] = true
    }
    try {
      const res = await this.#model.client.call<SetResponse<{ id: Id }>>('EmailSubmission/set', {
        create: {
          send: {
            identityId: identity.id,
            emailId: savedId,
            envelope: {
              mailFrom: { email: identity.email, parameters: null },
              rcptTo: recipients(draft).map((email) => ({ email, parameters: null })),
            },
          },
        },
        onSuccessUpdateEmail: { '#send': onSuccess },
      })
      const err = res.notCreated?.send
      if (err !== undefined) throw new JmapError(err.type, err.description ?? `Not sent: ${err.type}`)
      if (draft.replyOf !== null)
        await this.#model.client
          .call('Email/set', { update: { [draft.replyOf.emailId]: { [`keywords/${draft.replyOf.keyword}`]: true } } })
          .catch(() => {})
      this.store.set({ status: 'sent' })
      this.#model.notify('Message sent')
      return true
    } catch (err) {
      this.store.set({ status: 'editing', error: errorText(err) })
      return false
    }
  }

  /** Destroys the saved draft and closes. */
  async discard(): Promise<void> {
    this.#timers.clear(this.#autosave)
    this.#timers.clear(this.#sendTimer)
    await this.#saving?.catch(() => {})
    const id = this.state.savedId
    this.store.set({ status: 'closed' })
    if (id !== null) await this.#model.client.call('Email/set', { destroy: [id] }).catch(() => {})
  }

  /** Closes, saving unsaved changes first unless the draft is empty. */
  async close(): Promise<void> {
    if (this.state.status === 'scheduled' || this.state.status === 'sending') return
    this.#timers.clear(this.#autosave)
    const { draft, dirty, status } = this.state
    if (status === 'editing' && dirty && !isDraftEmpty(draft, signatureBlock(this.identity())))
      await this.save().catch(() => {})
    this.store.set({ status: 'closed' })
  }
}
