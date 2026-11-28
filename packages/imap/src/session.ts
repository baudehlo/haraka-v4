import type {
  AccountId,
  AuthIdentity,
  BaseCtx,
  CommandId,
  DecideSpec,
  ListenerInfo,
  ObserveSpec,
  ResolvedScope,
  SessionId,
  TlsInfo,
  TraceId,
  TransformSpec,
  Uid,
  Modseq,
  MailboxId,
} from '@haraka/core'
import type { AccountStore, MailboxInfo } from '@haraka/store'
import type { Engine } from '@haraka/wire'
import type { Command, CommandName, ParseError } from './ast.ts'
import type { FramerError } from './framer.ts'
import type { Response } from './responses.ts'

export type ImapState = 'not-authenticated' | 'authenticated' | 'selected' | 'logout'

/** Every capability the server can advertise, all tiers (08 §2). */
export type ImapCapability =
  | 'IMAP4rev1'
  | 'IMAP4rev2'
  | 'STARTTLS'
  | 'LOGINDISABLED'
  | `AUTH=${string}`
  | 'SASL-IR'
  | 'ENABLE'
  | 'IDLE'
  | 'NAMESPACE'
  | 'UNSELECT'
  | 'UIDPLUS'
  | 'ESEARCH'
  | 'SEARCHRES'
  | 'LIST-EXTENDED'
  | 'LIST-STATUS'
  | 'MOVE'
  | 'LITERAL+'
  | 'LITERAL-'
  | 'BINARY'
  | 'SPECIAL-USE'
  | 'STATUS=SIZE'
  | 'ID'
  | 'CHILDREN'
  | 'CREATE-SPECIAL-USE'
  | 'UTF8=ACCEPT'
  | `APPENDLIMIT=${number}`
  | 'CONDSTORE'
  | 'QRESYNC'
  | 'COMPRESS=DEFLATE'
  | 'QUOTA'
  | 'QUOTA=RES-STORAGE'
  | 'QUOTA=RES-MESSAGE'
  | 'QUOTASET'
  | 'SORT'
  | 'SORT=DISPLAY'
  | 'THREAD=ORDEREDSUBJECT'
  | 'THREAD=REFERENCES'
  | 'ESORT'
  | 'CONTEXT=SEARCH'
  | 'CONTEXT=SORT'
  | 'PARTIAL'
  | 'PREVIEW'
  | 'ACL'
  | `RIGHTS=${string}`
  | 'METADATA'
  | 'METADATA-SERVER'
  | 'LIST-METADATA'
  | 'OBJECTID'
  | 'MULTIAPPEND'
  | 'WITHIN'
  | 'SAVEDATE'
  | 'JMAPACCESS'
  | 'REPLACE'
  | 'NOTIFY'
  | 'CATENATE'
  | 'URLAUTH'
  | 'URLAUTH=BINARY'
  | 'MULTISEARCH'
  | 'UIDONLY'
  | 'UIDBATCHES'
  | `MESSAGELIMIT=${number}`
  | 'INPROGRESS'
  | 'XAPPLEPUSHSERVICE'

/** What the engine emits to the session layer. */
export type ImapEngineEvent =
  | { readonly type: 'command'; readonly command: Command; readonly id: CommandId }
  | { readonly type: 'parse-error'; readonly error: ParseError }
  /** The session must answer with `accept-literal` or `reject-literal` before more input is parsed. */
  | {
      readonly type: 'literal-announced'
      readonly tag: string | null
      readonly command: CommandName | null
      readonly size: number
      readonly sync: boolean
      readonly binary: boolean
    }
  | { readonly type: 'idle-done' }
  | { readonly type: 'auth-line'; readonly response: string }
  | { readonly type: 'limit'; readonly error: FramerError; readonly tag: string | null }
  | { readonly type: 'closed'; readonly error?: Error }

export type ImapEngineInput =
  | { readonly type: 'responses'; readonly responses: readonly Response[] }
  | { readonly type: 'accept-literal' }
  | { readonly type: 'reject-literal'; readonly response: Response }
  | { readonly type: 'mode'; readonly mode: 'command' | 'idle' | 'authenticate' }
  /** After the tagged OK to STARTTLS / COMPRESS. */
  | { readonly type: 'starttls' }
  | { readonly type: 'compress' }
  | { readonly type: 'enable'; readonly utf8Accept?: boolean; readonly uidOnly?: boolean }
  | { readonly type: 'logout' }

export type ImapEngine = Engine<ImapEngineInput, ImapEngineEvent>

/**
 * The per-session view of the selected mailbox (08 §4.4). It holds only what keeps sequence numbers right: flags are
 * read from the store, never cached here.
 */
export interface MailboxView {
  readonly mailbox: MailboxInfo
  readonly readOnly: boolean
  /** Sorted UIDs the client knows; index + 1 = sequence number. */
  readonly uids: Uint32Array
  readonly uidNext: Uid
  readonly highestModseq: Modseq
  /** Changes from the change log not yet reported to this client. */
  readonly pendingExpunges: readonly Uid[]
  readonly pendingExists: number
  seqToUid(seq: number): Uid | undefined
  uidToSeq(uid: Uid): number | undefined
}

export interface ImapSessionState {
  readonly id: SessionId
  readonly listener: ListenerInfo
  readonly remote: { readonly ip: string; readonly port: number }
  readonly tls: TlsInfo | null
  readonly state: ImapState
  readonly auth: AuthIdentity | null
  readonly account: AccountId | null
  readonly enabled: ReadonlySet<string>
  readonly selected: MailboxView | null
  readonly clientId: ReadonlyMap<string, string | null> | null
  readonly compressed: boolean
  readonly traceId: TraceId
  readonly scope: ResolvedScope
}

/**
 * A command handler (08 §4.4): awaits its store call, then returns typed responses. It never writes to the socket;
 * that ordering is the "nothing before COMMIT" rule. Commands of one session run strictly one at a time.
 */
export type CommandHandler<N extends CommandName = CommandName> = (
  cmd: Extract<Command, { readonly name: N }>,
  session: ImapSessionState,
  store: AccountStore | null,
  signal: AbortSignal,
) => Promise<CommandResult>

export interface CommandResult {
  readonly responses: readonly Response[]
  readonly next?: {
    readonly state?: ImapState
    readonly selected?: MailboxView | null
    readonly mode?: 'idle' | 'authenticate'
  }
}

export interface ImapCtx<C> extends BaseCtx<C> {
  readonly imap: ImapSessionState
  readonly command: CommandId | null
}

export interface ImapAppendInfo {
  readonly mailbox: MailboxId | null
  readonly mailboxName: string
  readonly size: number
  readonly flags: readonly string[]
}

declare module '@haraka/core' {
  interface CtxMap<C> {
    imap: ImapCtx<C>
  }
  interface TargetMap {
    imap: ImapSessionState
  }
  /** A crash in an IMAP decide hook is a tagged `NO [UNAVAILABLE]` (RFC 5530), the IMAP form of a 4xx (00 §9.1). */
  interface HookMap {
    /** Before the greeting; reject = `* BYE`, accept with text = `* OK` text. */
    imap_connect: DecideSpec<'imap', [], 'accept' | 'reject' | 'tempfail' | 'disconnect'>
    /** After SASL or LOGIN verified the credentials. */
    imap_auth: DecideSpec<'imap', [identity: AuthIdentity], 'accept' | 'reject' | 'tempfail' | 'disconnect'>
    imap_capabilities: TransformSpec<'imap', readonly ImapCapability[]>
    /** Per-command policy, and the handler for `X-UNKNOWN` commands registered by plugins (`reply`). */
    imap_command: DecideSpec<'imap', [command: Command], 'reject' | 'tempfail' | 'disconnect' | 'reply'>
    /** Before any literal byte is accepted: quota, size, policy (`reject` = tagged NO before the `+`). */
    imap_append: DecideSpec<'imap', [append: ImapAppendInfo], 'reject' | 'tempfail'>
    imap_disconnect: ObserveSpec<'imap', []>
  }
}
