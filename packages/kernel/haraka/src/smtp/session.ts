// biome-ignore-all lint/suspicious/noExplicitAny: the compat Connection is v3-shaped and untyped
import diagnostics_channel from 'node:diagnostics_channel'
import net, { type BlockList } from 'node:net'
import type {
  Accept,
  Address,
  AuthIdentity,
  DecidedBy,
  Decision,
  DomainName,
  Logger,
  ListenerInfo,
  Recipient,
  Tempfail,
  TransactionId,
  Reply,
  ResolvedScope,
  Services,
  TlsInfo,
} from '@haraka/core'
import { type Kernel, tempfail } from '@haraka/core'
import { inAddressList } from '@haraka/core/public-net'
import { SpoolPause } from '@haraka/core/spool'
import type { SaslExchange, SaslService } from '@haraka/sasl'
import { banServiceRef } from '@haraka/ban'
import { Address as EmailAddress } from '@haraka/email-address'
import {
  advertise,
  type ExtensionRegistry,
  parseXclient,
  type QueueReceipt,
  type RespondHook,
  type SmtpCommand,
  type SmtpServerEvent,
  type SmtpServerInput,
} from '@haraka/smtp'
import type { DriverConnection } from '@haraka/wire'
import { directDeliverRef, type PendingMessage, recipientCheckRef } from '@haraka/queue'
import { dsnReporterRef } from '@haraka/outbound'
import { srsLookup } from '@haraka/queue'
import { date_to_str } from '@haraka/utils'
import * as constants from '@haraka/constants'
import type { HarakaHooks } from '../hooks.ts'
import type { CompatHost } from '../legacy/compat.ts'
import { bindLegacy } from '../legacy/plugins.ts'
import { DISCARD_LANE, type Lanes, laneGroup, laneShares, type Share } from '../lanes.ts'
import { shareView, type V3Route, watchRcptRoute } from '../legacy/lanes.ts'
import { jsonNotes, tryDirectLocal } from '../queue-default.ts'
import { recordSenderAuth, refusalDecision } from './backscatter.ts'
import { mapReply } from './replies.ts'
import type { BodyBudget, MessageBody, SpoolSettings } from './body.ts'
import { credentialProbe } from './credentials.ts'
import { checkHeaders, checkMailFrom, type Submitter, submitter } from './sender-check.ts'
import { type RecipientMeta, remoteState, SmtpSession, type SmtpTransaction } from './state.ts'

const states = constants.connection.state as Record<string, number>

/** Engine events plus the TLS upgrade, which the driver reports only to the engine (see `withTlsEvents`). */
export type SessionEvent = SmtpServerEvent | { readonly type: 'tls'; readonly tls: TlsInfo }

export interface SmtpSettings {
  readonly me: string
  /** `required`: submission (RFC 6409 §4.3) — MAIL needs AUTH first; `none` hides AUTH. */
  readonly auth: 'none' | 'optional' | 'required'
  /** Peers allowed to send XCLIENT (Postfix XCLIENT_README). */
  readonly xclient: BlockList | null
  readonly maxMessageBytes: number
  readonly maxReceived: number
  readonly addReceived: boolean
  readonly cleanAuthResults: boolean
  /** After `<host> `; a line break starts another line (v3 `message.greeting[]`). */
  readonly banner: string
  /** v3 `uuid.banner_chars`: that much of the session id, in parentheses, after the first banner line. */
  readonly bannerUuidChars: number
  /** v3 `message.helo` and `message.close`: the EHLO/HELO and QUIT texts. */
  readonly heloText: string
  readonly closeText: string
  /** Authenticated sessions send only as their own addresses and those they hold a send right for. */
  readonly senderCheck: boolean
}

/** Where accepted mail goes when no `queue` plugin took it, and which recipients are ours. */
export interface DeliveryRules {
  /** `local`: mailboxes here, `relay`: accepted and forwarded; null: not ours. */
  domain(domain: string, signal: AbortSignal): Promise<'local' | 'relay' | null>
  /** True when a local address resolves to a mailbox, alias, list or catch-all. */
  exists(address: string, signal: AbortSignal): Promise<boolean>
  /** Something consumes local mail (`deliver`, or the caller's own queue); else mail for local domains gets v3's 451. */
  readonly localDelivery: boolean
  readonly lanes: Lanes
  /** The core default queue (null: no queue store, v3's 451 "Queuing declined"). */
  enqueue:
    | ((
        session: SmtpSession,
        txn: SmtpTransaction,
        signal: AbortSignal,
        onlyRcpts?: readonly Recipient[],
      ) => Promise<QueueReceipt>)
    | null
}

export interface ExplainRecord {
  readonly decisions: SmtpTransaction['decisions']
  readonly changes: SmtpTransaction['changes']['entries']
}

/** What every session of one listener shares. */
export interface SmtpRuntime {
  readonly listener: ListenerInfo
  /** The listener's scope (00 §4.3), resolved once: every session starts in it. */
  readonly scope: ResolvedScope
  readonly kernel: Kernel<HarakaHooks>
  readonly services: Services
  readonly settings: SmtpSettings
  readonly extensions: ExtensionRegistry
  readonly rules: DeliveryRules
  readonly sasl: SaslService | null
  /** The v3 `server` object legacy plugins get (`server.notes`). */
  readonly legacyServer: Record<string, any>
  readonly sessionOf: WeakMap<object, SmtpSession>
  readonly explained: (id: string, record: ExplainRecord) => void
  /** deliver.ini `[srs]`: bounces to rewritten senders in this domain are sent back to the original sender. */
  readonly srs: { readonly secret: string; readonly domain: string } | null
  /** smtp.ini `max_message_memory`, shared by every SMTP listener of the process. */
  readonly bodies: BodyBudget
  /** connection.ini `spool_after`, `spool_dir`. */
  readonly spool: SpoolSettings
}

const channels = {
  sessionStart: diagnostics_channel.channel('haraka:session:start'),
  sessionEnd: diagnostics_channel.channel('haraka:session:end'),
  txnStart: diagnostics_channel.channel('haraka:transaction:start'),
  txnEnd: diagnostics_channel.channel('haraka:transaction:end'),
  decision: diagnostics_channel.channel('haraka:decision'),
  /** `{ session, txn, bytes, outcome }`: a message's size once its data is in. */
  message: diagnostics_channel.channel('haraka:message'),
}

const r = (code: number, enhanced: Reply['enhanced'] | undefined, ...lines: string[]): Reply =>
  enhanced === undefined ? { code, lines } : { code, enhanced, lines }

const toAddress = (raw: string): Address => new EmailAddress(`<${raw}>`) as unknown as Address

const b64 = (data: Uint8Array) => Buffer.from(data).toString('base64')

let cachedDateSec = -1
let cachedDateStr = ''
function rfc5322Now(): string {
  const now = Date.now()
  const sec = Math.floor(now / 1000)
  if (sec !== cachedDateSec) {
    cachedDateSec = sec
    cachedDateStr = date_to_str(new Date(sec * 1000))
  }
  return cachedDateStr
}

/**
 * One SMTP session: engine events in, kernel phases, replies out (00 §3.2; v3 connection.js as the behaviour
 * reference). Legacy plugins see the compat Connection, a view over this session's state.
 */
export class SessionDriver implements CompatHost {
  readonly #rt: SmtpRuntime
  readonly #conn: DriverConnection<SmtpServerInput>
  readonly session: SmtpSession
  /** v3 LOOP: after a connect-time refusal every command but QUIT gets the same reply. */
  #loop: Reply | null = null
  #sasl: SaslExchange | null = null
  /** Success with server-final data (SCRAM `v=`) sent as a 334, waiting for the client's empty line. */
  #saslDone: AuthIdentity | null = null
  #authMechanism = ''
  /** The client's SASL responses for the exchange in progress; read once at success, then dropped. */
  #authResponses: Uint8Array[] = []
  #closed = false
  /** The command waiting for its reply; a v3 plugin answering through `connection.respond` fills it. */
  #pending = false
  #legacyReplied = false
  /** The authenticated principal's send rules, read once per AUTH. */
  #submitter: Promise<Submitter> | null = null
  /** The budget refused a chunk: the transaction ends with 452. */
  #noRoom = false
  /** Stops reading the socket while the transaction's spool is behind. */
  readonly #spoolPause: SpoolPause

  constructor(rt: SmtpRuntime, conn: DriverConnection<SmtpServerInput>) {
    this.#rt = rt
    this.#conn = conn
    this.#spoolPause = new SpoolPause(conn)
    const info = conn.info
    this.session = new SmtpSession(conn.id, {
      protocol: 'smtp',
      listener: rt.listener,
      remote: info.remote,
      local: { ip: info.local.ip, port: info.local.port, host: rt.settings.me },
      proxy: info.proxy,
      tls: info.tls,
      scope: rt.scope,
      host: this,
      server: rt.legacyServer,
    })
    bindLegacy(this.session, { connection: this.session.connection as never })
  }

  /** The connection's logger with origin `smtp`, built on first use and again after a transaction rebind. */
  #logger: Logger | undefined

  /** Bound to the trace id too, so a session line joins its OTel trace (text sinks print it while tracing is on). */
  get #log(): Logger {
    this.#logger ??= this.#conn.log.child({ origin: 'smtp', trace_id: this.session.traceId })
    return this.#logger
  }

  #rebind(txn: TransactionId | undefined): void {
    this.#conn.rebind({ txn_id: txn })
    this.#logger = undefined
  }

  // --- output

  #submit(reply: Reply, after?: 'starttls' | 'close' | 'command' | 'data' | 'auth-continue'): void {
    if (this.#closed) return
    this.#pending = false
    // v3 plugins read last_response after refusals; keeping every 250 would cost each idle session its EHLO text
    if (reply.code >= 400) this.session.state.lastResponse = `${reply.code} ${reply.lines.join(' ')}`
    this.#conn.submit(after === undefined ? { type: 'reply', reply } : { type: 'reply', reply, after })
  }

  /** The compat Connection's `disconnect()`. */
  disconnect(): void {
    this.#close('plugin disconnect')
  }

  /** v3 plugins that answer a command themselves (`unrecognized_command` + `connection.respond`). */
  respond(reply: Reply): void {
    if (!this.#pending || this.#closed) return
    this.#legacyReplied = true
    this.#submit(reply)
  }

  #close(reason: string): void {
    if (this.#closed) return
    this.session.state.phase = states.DISCONNECTING
    this.#conn.close(reason)
  }

  #record(hook: string, decision: Decision | undefined, decidedBy: DecidedBy | null, reply: Reply | null): void {
    if (decision === undefined || decidedBy === null) return
    const rec = reply === null ? { decision, decidedBy } : { decision, decidedBy, reply }
    ;(this.session.transaction?.decisions ?? this.session.decisions).push(rec)
    const ids = { session: this.session.id, txn: this.session.transaction?.id ?? null }
    channels.decision.publish(reply === null ? { decidedBy, ...ids } : { decidedBy, reply, ...ids })
    if (decision.action === 'reject' || decision.action === 'tempfail') {
      this.#log.info(`${hook} ${decision.action} by ${decidedBy.plugin}: ${reply?.code ?? ''}`)
    }
  }

  #vars(rcpt?: Address): Record<string, string> {
    const from = this.session.transaction?.mailFrom
    return { sender: from ? from.format() : '<>', ...(rcpt ? { rcpt: rcpt.format() } : {}) }
  }

  // --- lifecycle

  /** connect_init → lookup_rdns → connect → banner (connection.js start). */
  async open(): Promise<void> {
    const { kernel } = this.#rt
    const s = this.session
    channels.sessionStart.publish({ session: s.id, traceId: s.traceId, protocol: s.protocol })
    if (this.#conn.log.isLevelEnabled('notice'))
      this.#log.notice(
        `connect ip=${s.remote.ip} port=${s.remote.port} local_ip=${s.local.ip} local_port=${s.local.port}`,
      )
    const ban = await this.#rt.services.find(banServiceRef)?.isBanned(s.remote.ip, this.#conn.signal)
    if (ban?.banned) {
      this.#log.notice(`refused banned ${s.remote.ip}${ban.reason ? `: ${ban.reason}` : ''}`)
      return this.#bannerReply(r(421, '4.7.0', `${s.local.host} Too many failures; try again later`), true)
    }
    const init = await kernel.lifecycle('connect_init', s)
    if (init.decision) return this.#banner(init.decision, true)
    const rdns = await kernel.provide('lookup_rdns', s)
    if (rdns.decision) {
      const m = mapReply('lookup_rdns', rdns.decision)
      this.#record('lookup_rdns', rdns.decision, rdns.decidedBy, m.reply)
      return this.#bannerReply(m.reply as Reply, m.close)
    }
    s.remote.host = typeof rdns.value === 'string' ? rdns.value : await this.#reverse()
    s.remote.info ??= s.remote.host
    const out = await kernel.decide('connect', s)
    const m = mapReply('connect', out.decision)
    this.#record('connect', out.decision, out.decidedBy, m.reply)
    const reply = m.reply as Reply
    if (reply.code === 220) {
      const lines = reply.lines.length && reply.lines[0] !== '' ? reply.lines : this.#greeting()
      return this.#conn.submit({ type: 'banner', reply: { code: 220, lines } })
    }
    return this.#bannerReply(reply, m.close)
  }

  #greeting(): string[] {
    const s = this.session
    const { banner, bannerUuidChars } = this.#rt.settings
    const [first, ...rest] = banner.split('\n')
    const id = bannerUuidChars > 0 ? ` (${s.id.slice(0, bannerUuidChars)})` : ''
    return [`${s.local.host} ${first}${id}`, ...rest]
  }

  #banner(decision: Decision, close: boolean): void {
    const d = decision as Tempfail
    this.#bannerReply(r(d.code, d.enhanced, ...(typeof d.text === 'string' ? [d.text] : d.text)), close)
  }

  /** A refusing greeting: 421 closes (RFC 5321 §3.1), 554 stays to answer QUIT (v3 LOOP). */
  #bannerReply(reply: Reply, close: boolean): void {
    if (reply.code !== 421 && !close) this.#loop = reply
    this.#conn.submit({ type: 'banner', reply })
    if (close) this.#close('refused at connect')
  }

  async #reverse(): Promise<string> {
    const ip = this.session.remote.ip
    try {
      const { promises } = await import('node:dns')
      const names = await promises.reverse(ip)
      return names[0] ?? 'Unknown'
    } catch (err) {
      const code = (err as { code?: string }).code
      return code === 'ENOTFOUND' || code === 'ENODATA' ? 'NXDOMAIN' : 'DNSERROR'
    }
  }

  async closed(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    const s = this.session
    s.state.phase = states.DISCONNECTED
    s.remote.closed = true
    this.#rt.kernel.abort(s)
    this.#sasl?.abort()
    if (s.transaction) this.#endTransaction('aborted')
    this.#rt.kernel.observe('disconnect', s)
    if (this.#conn.log.isLevelEnabled('notice'))
      this.#log.notice(
        `disconnect ip=${s.remote.ip} rdns=${s.remote.host ?? ''} helo=${s.state.hello.host ?? ''} relay=${s.relaying ? 'Y' : 'N'} early=${s.state.earlyTalker ? 'Y' : 'N'} txns=${s.transactionCount} rcpts=${s.state.rcptCount.accept}/${s.state.rcptCount.tempfail}/${s.state.rcptCount.reject} msgs=${s.state.msgCount.accept}/${s.state.msgCount.tempfail}/${s.state.msgCount.reject} errors=${s.errors} time=${((Date.now() - s.startedAt) / 1000).toFixed(3)}`,
      )
    if (channels.sessionEnd.hasSubscribers)
      channels.sessionEnd.publish({
        session: s.id,
        durationMs: Date.now() - s.startedAt,
        protocol: s.protocol,
      })
  }

  // --- events

  onEvent(ev: SessionEvent): void | Promise<void> {
    switch (ev.type) {
      case 'command':
        this.#pending = true
        this.#legacyReplied = false
        this.session.state.currentLine = ev.raw
        if (this.#loop !== null && ev.command.verb !== 'QUIT') {
          // RFC 5321 §3.1: after a 554 greeting the server waits for QUIT and answers 503 to anything else
          const loop = this.#loop
          return this.#submit(loop.code >= 500 ? { ...loop, code: 503, enhanced: '5.5.1' } : loop)
        }
        return this.#command(ev.command)
      case 'data':
        return this.#data(ev.bytes, ev.last)
      case 'auth-response':
        this.#pending = true
        return this.#authStep(ev.response)
      case 'tls':
        return this.#tlsUp(ev.tls)
      case 'protocol-error':
        if (ev.error === 'message-too-large' && this.session.transaction) this.session.transaction.tooLarge = true
        if (ev.error === 'early-talker') this.session.state.earlyTalker = true
        this.session.state.errors++
        this.#log.info(`protocol error ${ev.error}${ev.raw === undefined ? '' : `: ${ev.raw}`}`)
        return
      case 'closed':
        return this.closed()
    }
  }

  #command(c: SmtpCommand): void | Promise<void> {
    switch (c.verb) {
      case 'EHLO':
      case 'HELO':
      case 'LHLO':
        return this.#hello(c.verb, c.host)
      case 'MAIL':
        return this.#mail(c.from.raw, c.params)
      case 'RCPT':
        return this.#rcpt(c.to.raw, c.params)
      case 'DATA':
        return this.#dataCommand()
      case 'BDAT':
        return this.#bdat(c.size, c.last)
      case 'RSET':
        return this.#rset()
      case 'NOOP':
        return this.#simple('noop', [])
      case 'QUIT':
        return this.#quit()
      case 'VRFY':
        return this.#simple('vrfy', [c.argument])
      case 'STARTTLS':
        return this.#submit(r(220, '2.0.0', 'Go ahead.'), 'starttls')
      case 'AUTH':
        return this.#auth(c.mechanism, c.initialResponse)
      case 'UNKNOWN':
        if (c.name.toUpperCase() === 'XCLIENT') return this.#xclient(c.rest)
        // the listener reads a PROXY header before the session starts; a PROXY line now came from the client
        if (c.name.toUpperCase() === 'PROXY') {
          const why = this.session.proxy ? 'PROXY already applied' : 'PROXY not allowed'
          return this.#submit(r(421, '4.7.0', why), 'close')
        }
        return this.#unrecognized(c.name, c.rest)
      // RFC 5321 §4.1.1.8: HELP answers 214, as in v3
      case 'HELP':
        return this.#submit(r(214, '2.0.0', 'See https://haraka.github.io'))
      case 'EXPN':
        return this.#unrecognized(c.verb, c.argument)
    }
  }

  async #simple(hook: 'noop' | 'vrfy', args: readonly unknown[]): Promise<void> {
    const out =
      hook === 'noop'
        ? await this.#rt.kernel.decide('noop', this.session)
        : await this.#rt.kernel.decide('vrfy', this.session, args[0] as string)
    this.#answer(hook, out.decision, out.decidedBy)
  }

  /** Sends the mapped reply and applies the effects the caller does not handle itself. */
  #answer(hook: RespondHook, decision: Decision | undefined, decidedBy: DecidedBy | null, rcpt?: Address) {
    const m = mapReply(hook, decision, this.#vars(rcpt))
    this.#record(hook, decision, decidedBy, m.reply)
    if (m.effects.includes('errors++')) this.session.state.errors++
    if (m.reply !== null) this.#submit(m.reply, m.close ? 'close' : undefined)
    return m
  }

  async #unrecognized(verb: string, rest: string): Promise<void> {
    const out = await this.#rt.kernel.decide('unrecognized_command', this.session, verb, rest)
    if (this.#legacyReplied || !this.#pending) return
    if (out.decision?.action === 'reply' && out.decision.reply.code !== 0) {
      this.#record('unrecognized_command', out.decision, out.decidedBy, out.decision.reply)
      return this.#submit(out.decision.reply, out.decision.disconnect ? 'close' : undefined)
    }
    // RFC 5321 §3.5.2: EXPN is a known command this server does not implement
    if (verb === 'EXPN' && mapReply('unrecognized_command', out.decision).effects.includes('errors++')) {
      const notImplemented = r(502, '5.5.1', 'Command not implemented')
      this.#record('unrecognized_command', out.decision, out.decidedBy, notImplemented)
      this.session.state.errors++
      return this.#submit(notImplemented)
    }
    const m = this.#answer('unrecognized_command', out.decision, out.decidedBy)
    if (m.reply === null && this.#pending) this.#submit(r(500, '5.5.1', 'Unrecognized command'))
  }

  async #hello(verb: 'EHLO' | 'HELO' | 'LHLO', host: string): Promise<void> {
    const s = this.session
    await this.#resetTransaction()
    s.state.hello = { verb, host }
    s.state.esmtp = verb !== 'HELO'
    const out =
      verb === 'HELO' ? await this.#rt.kernel.decide('helo', s, host) : await this.#rt.kernel.decide('ehlo', s, host)
    const hook = verb === 'HELO' ? 'helo' : 'ehlo'
    if (out.decision && out.decision.action !== 'accept') {
      s.state.hello = { verb: null, host: null }
      s.state.esmtp = false
      this.#answer(hook, out.decision, out.decidedBy)
      return
    }
    this.#record(hook, out.decision, out.decidedBy, null)
    const greeting = `${s.local.host} Hello ${s.remote.host ?? 'Unknown'} [${s.remote.ip}], ${this.#rt.settings.heloText}`
    if (verb === 'HELO') return this.#submit(r(250, undefined, greeting))
    const caps = await this.#rt.kernel.transform('capabilities', s, advertise(this.#rt.extensions, s))
    s.state.capabilities = caps.value
    s.state.pipelining = caps.value.includes('PIPELINING')
    this.#submit(r(250, undefined, greeting, ...caps.value))
  }

  async #resetTransaction(): Promise<void> {
    if (this.session.transaction === null) return
    this.#endTransaction('reset')
    await this.#rt.kernel.lifecycle('reset_transaction', this.session)
  }

  #endTransaction(outcome: 'queued' | 'rejected' | 'tempfailed' | 'reset' | 'aborted'): void {
    const txn = this.session.transaction as SmtpTransaction
    void txn.body?.dispose()
    this.#noRoom = false
    this.#rt.explained(txn.id, { decisions: txn.decisions, changes: txn.changes.entries })
    channels.txnEnd.publish({ txn: txn.id, outcome })
    this.session.end()
    this.#rebind(undefined)
  }

  async #mail(raw: string, params: Readonly<Record<string, string | true>>): Promise<void> {
    const s = this.session
    // RFC 6409 §4.3: authorization established another way (a relay ACL plugin) stands in for AUTH, as in v3
    if (this.#rt.settings.auth === 'required' && s.auth === null && !s.relaying) {
      return this.#submit(r(530, '5.7.0', 'Authentication required'))
    }
    let from: Address
    try {
      from = toAddress(raw)
    } catch (err) {
      return this.#submit(r(501, '5.1.7', `Invalid MAIL FROM address <${raw}>: ${(err as Error).message}`))
    }
    // the parser takes a bare <postmaster>, which RFC 5321 §4.1.1.3 allows only in RCPT TO; a reverse-path (§4.1.2)
    // is <> or has a domain
    if (!from.isNull() && !from.host) {
      return this.#submit(r(501, '5.1.7', `Invalid MAIL FROM address <${raw}>: a domain is required`))
    }
    const refused = await this.#checkSender((sub, signal) => checkMailFrom(sub, raw, signal))
    if (refused !== null) return this.#submit(refused)
    const txn = s.begin()
    this.#rt.sessionOf.set(txn, s)
    txn.mailFrom = from
    txn.mailParams = params
    this.#rebind(txn.id)
    channels.txnStart.publish({ session: s.id, txn: txn.id })
    const out = await this.#rt.kernel.decide('mail', txn, from, params)
    const m = this.#answer('mail', out.decision, out.decidedBy)
    if (m.reply === null || m.reply.code >= 300) {
      if (m.reply === null) this.#submit(r(250, '2.1.0', `${from.format()} OK`))
      else await this.#resetTransaction()
    }
  }

  async #rcpt(raw: string, params: Readonly<Record<string, string | true>>): Promise<void> {
    const s = this.session
    const txn = s.transaction as SmtpTransaction
    let rcpt: Address
    try {
      rcpt = toAddress(raw)
    } catch (err) {
      return this.#submit(r(501, '5.1.3', `Invalid RCPT TO address <${raw}>: ${(err as Error).message}`))
    }
    const list = txn.legacy.rcpt_to as Address[]
    txn.meta.set(rcpt, { params, status: 'pending', scopeDomain: null })
    list.push(rcpt)
    const recipient = txn.recipientOf(rcpt) as Parameters<Kernel<HarakaHooks>['decide']>[2]
    const stop = watchRcptRoute(txn.legacy, txn.v3Mapped)
    let decision: Decision | undefined
    let decidedBy: DecidedBy | null
    let route: V3Route
    try {
      const out = await this.#rt.kernel.decide('rcpt', txn, recipient as never)
      ;({ decision, decidedBy } = out.decision === undefined ? await this.#defaultRcpt(txn, rcpt) : out)
    } finally {
      route = stop()
    }
    if (decision?.action === 'accept' && (decidedBy?.plugin !== 'core' || !(decision as { text?: unknown }).text)) {
      const split = this.#laneOf(txn, rcpt, decision, decidedBy, route)
      if (split !== null) {
        const m = this.#answer('rcpt', split, decidedBy, rcpt)
        return this.#rcptDone(txn, rcpt, m.reply as Reply)
      }
      this.#record('rcpt', decision, decidedBy, null)
      const ok = await this.#rt.kernel.decide('rcpt_ok', txn, recipient as never)
      const m = this.#answer('rcpt_ok', ok.decision, ok.decidedBy, rcpt)
      return this.#rcptDone(txn, rcpt, m.reply as Reply)
    }
    const m = this.#answer('rcpt', decision, decidedBy, rcpt)
    this.#rcptDone(txn, rcpt, m.reply as Reply)
  }

  /**
   * Records an accepted recipient's lane: the one the accept names, else the accepting plugin's own. A transaction with
   * a recipient in an exclusive lane holds no recipient outside that lane and key: the in-session delivery has one
   * reply to DATA. The later recipient is deferred, as smtp_forward's split deferral did.
   */
  #laneOf(
    txn: SmtpTransaction,
    rcpt: Address,
    decision: Accept,
    decidedBy: DecidedBy | null,
    route: V3Route,
  ): Tempfail | null {
    const lanes = this.#rt.rules.lanes
    const m = txn.meta.get(rcpt) as RecipientMeta
    const name = decision.lane === undefined ? lanes.ownedBy(decidedBy?.plugin ?? '')?.name : decision.lane
    if (typeof name === 'string') {
      m.lane = name
      if (decision.laneKey !== undefined) m.laneKey = decision.laneKey
      if (lanes.get(name) === undefined)
        this.#log.warn(`${decidedBy?.plugin} put ${rcpt.address} in lane '${name}', which no plugin owns`)
    }
    // the v3 notes route the recipient whose chain wrote them; an explicit lane beats them
    const v3 = txn.v3Mapped
    if (name === undefined && route.discard) {
      m.lane = DISCARD_LANE.name
      v3.discard = true
    } else if (name === undefined && route.wants !== undefined) {
      m.lane = route.wants
      v3.wants.add(route.wants)
    }
    if (route.nextHop !== undefined) {
      m.nextHop = route.nextHop
      v3.nextHops.add(route.nextHop)
    }
    if (route.relay) m.relay = true
    const group = laneGroup(m)
    const exclusive = m.lane !== undefined && lanes.get(m.lane)?.exclusive === true
    const ex = txn.exclusiveGroup
    if ((ex !== null && ex !== group) || (exclusive && [...txn.laneGroups].some((g) => g !== group))) {
      delete m.lane
      delete m.laneKey
      delete m.nextHop
      return tempfail(450, '4.4.0', 'Split transaction, retry soon')
    }
    txn.laneGroups.add(group)
    if (exclusive) txn.exclusiveGroup = group
    return null
  }

  /** Built-in relay rules (07 §4.1): relaying sessions may send anywhere; others only to our domains and users. */
  async #defaultRcpt(
    txn: SmtpTransaction,
    rcpt: Address,
  ): Promise<{ decision: Decision | undefined; decidedBy: DecidedBy | null }> {
    const s = this.session
    const by = (reason: DecidedBy['reason']): DecidedBy => ({
      plugin: 'core',
      hook: 'rcpt',
      kind: 'decide',
      scope: { kind: 'server', name: '*' },
      reason,
      at: Date.now(),
    })
    if (s.relaying) return { decision: { action: 'accept' }, decidedBy: by('default') }
    const srs = this.#rt.srs
    if (srs !== null && /^SRS[01][=+-]/i.test(String(rcpt.user)) && String(rcpt.host).toLowerCase() === srs.domain) {
      // a bounce to a sender we rewrote when forwarding: it goes back to the original sender
      const original = srsLookup(rcpt.address, srs)
      if (original === null) {
        return {
          decision: {
            action: 'reject',
            code: 550,
            enhanced: '5.1.1',
            text: `${rcpt.format()} Invalid or expired SRS address`,
          },
          decidedBy: by('default'),
        }
      }
      if (!original.verified && (this.#rt.services.find(dsnReporterRef)?.unverified ?? 'drop') === 'drop') {
        this.#log.notice(`bounce to ${original.address} refused: the forwarded message's sender was not verified`)
        return {
          decision: {
            action: 'reject',
            code: 550,
            enhanced: '5.7.1',
            text: `${rcpt.format()} Bounces to this address are not relayed`,
          },
          decidedBy: by('default'),
        }
      }
      const list = txn.legacy.rcpt_to as Address[]
      const to = toAddress(original.address)
      txn.envelope.replaceRecipient(list.lastIndexOf(rcpt), to)
      ;(txn.meta.get(to) as RecipientMeta).status = 'accepted'
      return { decision: { action: 'accept' }, decidedBy: by('default') }
    }
    const signal = this.#conn.signal
    const host = String(rcpt.host).toLowerCase()
    const kind = await this.#rt.rules.domain(host, signal)
    if (kind === null) return { decision: undefined, decidedBy: null }
    if (kind === 'local' && !(await this.#rt.rules.exists(rcpt.address, signal))) {
      return {
        decision: { action: 'reject', code: 550, enhanced: '5.1.1', text: `${rcpt.format()} No such user here` },
        decidedBy: by('default'),
      }
    }
    if (kind === 'local') {
      const refused = await this.#refusal(rcpt, null)
      if (refused !== null) return { decision: refusalDecision(refused), decidedBy: by('default') }
    }
    ;(txn.meta.get(rcpt) as RecipientMeta).scopeDomain = host as DomainName
    return { decision: { action: 'accept' }, decidedBy: by('default') }
  }

  /** What the delivery step would certainly refuse; a failing check refuses nothing. */
  async #refusal(
    rcpt: Address,
    message: PendingMessage | (() => Promise<PendingMessage>) | null,
    size?: number,
  ): Promise<Reply | null> {
    const check = this.#rt.services.find(recipientCheckRef)
    if (check === undefined) return null
    try {
      return await check.refusal({
        rcpt,
        message,
        ...(size !== undefined ? { size } : {}),
        log: this.#log,
        signal: this.#conn.signal,
      })
    } catch (err) {
      this.#log.warn(`recipient check for ${rcpt.address} failed, accepting: ${(err as Error).message}`)
      return null
    }
  }

  /** True when `direct_local` is enabled and can handle delivery + synchronous refusal in one pass. */
  #hasQueuePlugin(): boolean {
    const k = this.#rt.kernel
    return typeof k.plans === 'function' && k.plans().some((p) => p.hook === 'queue' && p.entries.length > 0)
  }

  /**
   * End of DATA for one local recipient on an unauthenticated session: refused now when delivery would refuse it
   * (quota with the message size, the recipient's Sieve reject/ereject, RFC 5429 §2.1.1), so no bounce follows.
   * Transactions with more recipients are accepted and refusals at delivery go through the DSN rule.
   */
  async #refusedAtData(txn: SmtpTransaction): Promise<boolean> {
    const accepted = txn.rcpts.filter((r) => r.status === 'accepted')
    const rcpt = accepted[0]
    if (txn.relaying || accepted.length !== 1 || rcpt === undefined) return false
    const check = this.#rt.services.find(recipientCheckRef)
    if (check === undefined) return false
    const direct = this.#rt.services.find(directDeliverRef)
    if (direct?.enabled() && !this.#hasQueuePlugin()) {
      const notify = typeof rcpt.params.NOTIFY === 'string' ? rcpt.params.NOTIFY.toUpperCase() : ''
      if (!notify.includes('SUCCESS')) return false
    }
    if ((await this.#rt.rules.domain(String(rcpt.address.host).toLowerCase(), this.#conn.signal)) !== 'local')
      return false
    const body = txn.body as MessageBody
    // the check reads the message through the body's stream (in memory or spooled), never a buffered copy
    const loadMessage = async (): Promise<PendingMessage> => ({
      mailFrom: txn.mailFrom as Address,
      notes: jsonNotes(txn.notes.legacy),
      size: body.size,
      open: async () => body.stream(),
    })
    const refused = await this.#refusal(rcpt.address, loadMessage, body.size)
    if (refused === null) return false
    this.#log.info(`message refused for ${rcpt.address.address}: ${refused.code} ${refused.lines.join(' ')}`)
    this.#submit(refused)
    await this.#finish('rejected')
    return true
  }

  #rcptDone(txn: SmtpTransaction, rcpt: Address, reply: Reply): void {
    const s = this.session
    const ok = reply.code < 300
    const action = ok ? 'accept' : reply.code < 500 ? 'tempfail' : 'reject'
    s.state.rcptCount[action]++
    txn.legacy.rcpt_count[action]++
    const m = txn.meta.get(rcpt) as RecipientMeta
    m.status = ok ? 'accepted' : action === 'tempfail' ? 'tempfailed' : 'rejected'
    if (!ok) {
      const list = txn.legacy.rcpt_to as Address[]
      const i = list.lastIndexOf(rcpt)
      if (i >= 0) list.splice(i, 1)
    }
  }

  async #dataCommand(): Promise<void> {
    const txn = this.session.transaction as SmtpTransaction
    const out = await this.#rt.kernel.decide('data', txn)
    const m = this.#answer('data', out.decision, out.decidedBy)
    if (m.reply !== null && m.reply.code === 354) txn.startBody(this.#rt.spool, this.#rt.bodies)
    else if (m.reply === null) {
      txn.startBody(this.#rt.spool, this.#rt.bodies)
      this.#submit(r(354, undefined, 'go ahead, make my day'))
    } else await this.#resetTransaction()
  }

  #bdat(size: number, last: boolean): void | Promise<void> {
    const txn = this.session.transaction as SmtpTransaction
    if (txn.body === null) txn.startBody(this.#rt.spool, this.#rt.bodies)
    // RFC 3030 §2: the reply to a non-final chunk is written once the chunk is read; the final one follows DATA's
    if (!last) return this.#submit(r(250, '2.0.0', `${size} octets received`))
  }

  #data(bytes: Uint8Array, last: boolean): void | Promise<void> {
    const txn = this.session.transaction as SmtpTransaction
    if (last) {
      this.#pending = true
      return this.#endOfData(txn)
    }
    if (txn.tooLarge || this.#noRoom) return
    const body = txn.body as MessageBody
    if (!body.push(bytes)) {
      this.#noRoom = true
      this.#log.warn(
        `message memory full (${this.#rt.bodies.used} of ${this.#rt.bodies.max} bytes): 452 at end of data`,
      )
      return
    }
    // the disk is slower than the client: stop reading until the spool has written half its window
    this.#spoolPause.check(body.spool)
  }

  async #endOfData(txn: SmtpTransaction): Promise<void> {
    const s = this.session
    const { kernel, settings } = this.#rt
    txn.legacy.data_bytes = (txn.body as MessageBody).size
    if (this.#noRoom) {
      this.#submit(r(452, '4.3.1', 'Insufficient system storage, try again later'))
      return this.#finish('tempfailed')
    }
    if (txn.tooLarge) {
      this.#log.notice(`Incoming message exceeded max size of ${settings.maxMessageBytes}`)
      const out = await kernel.decide('max_data_exceeded', txn)
      this.#answer('max_data_exceeded', out.decision, out.decidedBy)
      return this.#finish('rejected')
    }
    await txn.finishBody()
    const spoolError = (txn.body as MessageBody).failed
    if (spoolError !== null) {
      this.#log.error(`message spool failed: ${spoolError.message}`, spoolError)
      this.#submit(r(452, '4.3.1', 'Insufficient system storage, try again later'))
      return this.#finish('tempfailed')
    }
    const headers = txn.headers
    if (headers.get('received').length > settings.maxReceived) {
      this.#submit(r(550, '5.4.6', 'Too many received headers - possible mail loop'))
      return this.#finish('rejected')
    }
    const refused = await this.#checkSender((sub, signal) => checkHeaders(sub, headers, signal))
    if (refused !== null) {
      this.#submit(refused)
      return this.#finish(refused.code < 500 ? 'tempfailed' : 'rejected')
    }
    if (settings.cleanAuthResults) {
      for (const v of headers.get('Authentication-Results')) headers.add('Original-Authentication-Results', v)
      headers.remove('Authentication-Results')
    }
    const ar = s.connection.auth_results()
    if (ar !== '') headers.add('Authentication-Results', ar)
    if (settings.addReceived) headers.prepend('Received', this.#received(txn))
    const post = await kernel.decide('data_post', txn)
    if (post.decision?.action === 'discard' || post.decision?.action === 'quarantine') {
      this.#record('data_post', post.decision, post.decidedBy, null)
      this.#log.info(`message ${post.decision.action}ed by ${post.decidedBy?.plugin}`)
      this.#submit(r(250, '2.0.0', `Message Queued (${txn.id})`))
      return this.#finish('queued')
    }
    const m = mapReply('data_post', post.decision)
    if (m.reply !== null) {
      this.#record('data_post', post.decision, post.decidedBy, m.reply)
      this.#submit(m.reply, m.close ? 'close' : undefined)
      return this.#finish(m.reply.code < 500 ? 'tempfailed' : 'rejected')
    }
    this.#record('data_post', post.decision, post.decidedBy, null)
    recordSenderAuth(s, txn)
    if (await this.#refusedAtData(txn)) return
    await this.#queue(txn)
  }

  async #queue(txn: SmtpTransaction): Promise<void> {
    const { kernel } = this.#rt
    const shares = laneShares(txn.legacy.rcpt_to, (a) => txn.meta.get(a), this.#rt.rules.lanes)
    if (shares.length > 1) return this.#queueShares(txn, shares)
    // a v3 notes.discard on every recipient is v3's whole-message discard, left to queue/discard as in v3
    if (shares[0]?.lane === DISCARD_LANE && !txn.v3Mapped.discard) {
      this.#log.info('message discarded: every recipient is in lane discard')
      this.#submit(r(250, '2.0.0', `Message Queued (${txn.id})`))
      return this.#finish('queued')
    }
    const hook = txn.relaying ? 'queue_outbound' : 'queue'
    const out = hook === 'queue' ? await kernel.provide('queue', txn) : await kernel.provide('queue_outbound', txn)
    let receipt: QueueReceipt | undefined = out.value
    if (out.decision !== undefined && receipt === undefined) {
      if (out.decision.action === 'discard' || out.decision.action === 'quarantine') {
        this.#record(hook, out.decision, out.decidedBy, null)
        this.#submit(r(250, '2.0.0', `Message Queued (${txn.id})`))
        return this.#finish('queued')
      }
      const m = this.#answer(hook, out.decision, out.decidedBy)
      return this.#finish(m.reply !== null && m.reply.code < 500 ? 'tempfailed' : 'rejected')
    }
    if (receipt === undefined) {
      let onlyRcpts: readonly Recipient[] | undefined
      const direct = hook === 'queue' ? this.#rt.services.find(directDeliverRef) : undefined
      if (direct?.enabled()) {
        try {
          const res = await tryDirectLocal(direct, this.session, txn, this.#rt.rules, this.#conn.signal)
          if (res.kind === 'delivered') {
            receipt = res.receipt
          } else if (res.kind === 'rejected') {
            this.#log.info(`direct local delivery refused: ${res.reply.code} ${res.reply.lines.join(' ')}`)
            this.#submit(res.reply)
            return this.#finish('rejected')
          } else if (res.remaining !== null) {
            onlyRcpts = res.remaining
          }
        } catch (err) {
          this.#log.error(`direct local delivery aborted: ${(err as Error).message}`, err as Error)
          this.#submit(r(451, '4.3.0', 'Delivery failed, try later'))
          return this.#finish('tempfailed')
        }
      }
      if (receipt === undefined) {
        const enqueue =
          hook === 'queue' && (await this.#localDeliveryMissing(onlyRcpts ?? txn.rcpts)) ? null : this.#rt.rules.enqueue
        if (enqueue === null) {
          this.#answer('queue', undefined, null)
          return this.#finish('tempfailed')
        }
        // v3 ran it in outbound.send_trans_email, which only relayed mail reached
        if (hook === 'queue_outbound') {
          const pre = await kernel.lifecycle('pre_send_trans_email', txn, txn)
          if (pre.decision) {
            const m = this.#answer(hook, pre.decision, pre.decidedBy)
            return this.#finish(m.reply !== null && m.reply.code < 500 ? 'tempfailed' : 'rejected')
          }
        }
        try {
          receipt = await enqueue(this.session, txn, this.#conn.signal, onlyRcpts)
        } catch (err) {
          this.#log.error(`queue failed: ${(err as Error).message}`, err as Error)
          this.#submit(r(451, '4.3.0', 'Queuing failed, try later'))
          return this.#finish('tempfailed')
        }
      }
    }
    this.#submit(r(250, '2.0.0', receipt.text ?? `Message Queued (${receipt.id})`))
    kernel.observe('queue_ok', txn, receipt)
    this.#finish('queued')
  }

  /**
   * Recipients in more than one lane: each share is handed on as if the message had only its recipients. Once one
   * share is delivered, a later share's refusal cannot become the DATA reply (the client would send everyone the
   * message again), so that share goes to the default queue instead.
   */
  async #queueShares(txn: SmtpTransaction, shares: readonly Share[]): Promise<void> {
    const inSession = shares.some((s) => s.lane?.exclusive)
    let receipt: QueueReceipt | undefined
    for (const share of shares) {
      const who = share.rcpts.map((a) => a.address).join(', ')
      if (share.lane === DISCARD_LANE) {
        this.#log.info(`discarded ${who}: lane discard`)
        continue
      }
      let out = await this.#withShare(txn, share, () => this.#offer(txn, share, inSession))
      if ('refused' in out && receipt !== undefined) {
        this.#log.warn(`lane ${share.name ?? '(none)'} refused ${who} after other recipients were delivered: queued`)
        out = await this.#withShare(txn, share, () => this.#enqueueShare(txn))
        if ('refused' in out) this.#log.error(`${who} not queued; the client may send the others the message again`)
      }
      if ('refused' in out) {
        const m = this.#answer(out.refused.hook, out.refused.decision, out.refused.decidedBy)
        return this.#finish(m.reply !== null && m.reply.code < 500 ? 'tempfailed' : 'rejected')
      }
      receipt ??= out.receipt
    }
    receipt ??= { id: txn.id as string, text: `Message Queued (${txn.id})` }
    this.#submit(r(250, '2.0.0', `Message Queued (${txn.id})`))
    this.#rt.kernel.observe('queue_ok', txn, receipt)
    this.#finish('queued')
  }

  /** The queue chain sees only the share's recipients, notes and relaying (`shareView`) while `fn` runs. */
  async #withShare<T>(txn: SmtpTransaction, share: Share, fn: () => Promise<T>): Promise<T> {
    const all = txn.legacy.rcpt_to
    const undo = shareView(txn.legacy, share, txn.v3Mapped)
    txn.legacy.rcpt_to = [...share.rcpts]
    try {
      return await fn()
    } finally {
      txn.legacy.rcpt_to = all
      undo()
    }
  }

  /** One share through the queue chain, else the default queue. */
  async #offer(txn: SmtpTransaction, share: Share, inSession: boolean) {
    const { kernel } = this.#rt
    const hook: 'queue' | 'queue_outbound' = txn.relaying ? 'queue_outbound' : 'queue'
    // alias targets added at DATA to an in-session forward are queued apart: the forward never widens after RCPT
    if (!(inSession && share.lane === undefined)) {
      const out = hook === 'queue' ? await kernel.provide('queue', txn) : await kernel.provide('queue_outbound', txn)
      if (out.value !== undefined) return { receipt: out.value }
      const d = out.decision
      if (d?.action === 'discard' || d?.action === 'quarantine') {
        this.#record(hook, d, out.decidedBy, null)
        return { receipt: { id: txn.id as string } }
      }
      if (d !== undefined) return { refused: { hook, decision: d as Decision, decidedBy: out.decidedBy } }
    }
    return this.#enqueueShare(txn)
  }

  async #enqueueShare(
    txn: SmtpTransaction,
  ): Promise<
    | { readonly receipt: QueueReceipt }
    | { readonly refused: { hook: RespondHook; decision: Decision | undefined; decidedBy: DecidedBy | null } }
  > {
    const hook: 'queue' | 'queue_outbound' = txn.relaying ? 'queue_outbound' : 'queue'
    const enqueue = hook === 'queue' && (await this.#localDeliveryMissing(txn.rcpts)) ? null : this.#rt.rules.enqueue
    if (enqueue === null) return { refused: { hook: 'queue', decision: undefined, decidedBy: null } }
    if (hook === 'queue_outbound') {
      const pre = await this.#rt.kernel.lifecycle('pre_send_trans_email', txn, txn)
      if (pre.decision) return { refused: { hook, decision: pre.decision, decidedBy: pre.decidedBy } }
    }
    try {
      return { receipt: await enqueue(this.session, txn, this.#conn.signal) }
    } catch (err) {
      this.#log.error(`queue failed: ${(err as Error).message}`, err as Error)
      return {
        refused: { hook: 'queue', decision: tempfail(451, '4.3.0', 'Queuing failed, try later'), decidedBy: null },
      }
    }
  }

  /** A recipient in a local domain with nothing to deliver local mail: v3's 451, not a 250 that is never delivered. */
  async #localDeliveryMissing(rcpts: readonly Recipient[]): Promise<boolean> {
    if (this.#rt.rules.localDelivery) return false
    for (const rcpt of rcpts) {
      if (rcpt.lane !== undefined && this.#rt.rules.lanes.get(rcpt.lane)?.consumer === false) continue
      if ((await this.#rt.rules.domain(String(rcpt.address.host).toLowerCase(), this.#conn.signal)) === 'local')
        return true
    }
    return false
  }

  #finish(outcome: 'queued' | 'rejected' | 'tempfailed'): Promise<void> {
    const s = this.session
    const key = outcome === 'queued' ? 'accept' : outcome === 'tempfailed' ? 'tempfail' : 'reject'
    s.state.msgCount[key]++
    const txn = s.transaction
    if (txn) {
      if (this.#conn.log.isLevelEnabled('notice'))
        this.#log.notice(
          `message mid=${txn.headers.first('Message-ID') ?? ''} size=${(txn.body as MessageBody).size} rcpts=${txn.legacy.rcpt_count.accept}/${txn.legacy.rcpt_count.tempfail}/${txn.legacy.rcpt_count.reject} from=${(txn.mailFrom as Address).format()} ${outcome}`,
        )
      if (channels.message.hasSubscribers)
        channels.message.publish({
          session: s.id,
          txn: txn.id,
          bytes: (txn.body as MessageBody).size,
          outcome,
        })
    }
    this.#endTransaction(outcome)
    return Promise.resolve(this.#rt.kernel.lifecycle('reset_transaction', s)).then(() => undefined)
  }

  /** RFC 5321 §4.4 trace field, v3's wording (connection.js received_line) and RFC 3848 protocol names. */
  #received(txn: SmtpTransaction): string {
    const s = this.session
    let proto = s.state.hello.verb === 'HELO' ? 'SMTP' : 'ESMTP'
    if (s.tls) proto += 'S'
    if (s.auth) proto += 'A'
    const tls = s.tls ? `\r\n\ttls ${s.tls.cipher}` : ''
    // RFC 5321 §4.1.3: an IPv6 address literal is tagged
    const remote = `${s.remote.host ?? 'Unknown'} [${net.isIPv6(s.remote.ip) ? 'IPv6:' : ''}${s.remote.ip}]`
    // RFC 5321 §4.4 has no envelope-from clause: the sender goes in a comment, its parentheses and backslashes quoted
    const from = (txn.mailFrom as Address).format().replace(/[()\\]/g, '\\$&')
    return `from ${s.state.hello.host} (${remote})\r\n\tby ${s.local.host} (Haraka) with ${proto} id ${txn.id}\r\n\t(envelope-from ${from})${tls};\r\n\t${rfc5322Now()}`
  }

  /** SH35 on listeners with `sender_check`, for authenticated sessions; null: go on. */
  async #checkSender(check: (s: Submitter, signal: AbortSignal) => Promise<Reply | null>): Promise<Reply | null> {
    const auth = this.session.auth
    if (!this.#rt.settings.senderCheck || auth === null) return null
    const signal = this.#conn.signal
    try {
      this.#submitter ??= submitter(this.#rt.services, auth, signal)
      const refused = await check(await this.#submitter, signal)
      if (refused !== null) this.#log.notice(`sender check user=${auth.username}: ${refused.lines.join(' ')}`)
      return refused
    } catch (err) {
      this.#submitter = null
      this.#log.error(`sender check failed: ${(err as Error).message}`, err as Error)
      return r(451, '4.7.1', 'Sender check unavailable, try again later')
    }
  }

  async #rset(): Promise<void> {
    await this.#rt.kernel.lifecycle('rset', this.session)
    await this.#resetTransaction()
    this.#submit(r(250, '2.0.0', 'OK'))
  }

  async #quit(): Promise<void> {
    await this.#rt.kernel.lifecycle('quit', this.session)
    this.#submit(r(221, '2.0.0', `${this.session.local.host} ${this.#rt.settings.closeText}`), 'close')
  }

  // --- STARTTLS, AUTH, XCLIENT

  #tlsUp(tls: TlsInfo): Promise<void> {
    const s = this.session
    s.tls = tls
    s.state.tls = {
      enabled: true,
      advertised: true,
      verified: tls.verified,
      cipher: { name: tls.cipher, version: tls.version, standardName: tls.cipher },
    }
    s.state.hello = { verb: null, host: null }
    // RFC 3207 §4.2: what AUTH granted before TLS is discarded with it; relaying from other sources (a v3 relay ACL) stays
    if (s.auth !== null) {
      s.setRelaying(false)
      delete s.notes.legacy.auth_user
      delete s.notes.legacy.auth_method
      this.#submitter = null
    }
    s.auth = null
    return this.#resetTransaction()
  }

  #saslContext() {
    const s = this.session
    return {
      protocol: 'smtp' as const,
      remoteIp: s.remote.ip,
      tls: s.tls,
      service: 'smtp',
      host: s.local.host,
      sessionId: s.id,
    }
  }

  async #auth(mechanism: string, initial: string | null): Promise<void> {
    const sasl = this.#rt.sasl
    const exchange = sasl?.start(mechanism.toUpperCase(), this.#saslContext()) ?? null
    if (exchange === null) return this.#submit(r(504, '5.5.4', 'Unrecognized authentication type'))
    this.#sasl = exchange
    this.#authMechanism = mechanism.toUpperCase()
    this.#authResponses = []
    const data = initial === null ? null : initial === '=' ? new Uint8Array(0) : Buffer.from(initial, 'base64')
    await this.#saslStep(data)
  }

  async #authStep(response: string): Promise<void> {
    const done = this.#saslDone
    if (done !== null) {
      this.#saslDone = null
      if (response === '') return this.#authenticated(done)
      return this.#submit(r(501, '5.0.0', 'Authentication aborted'))
    }
    const sasl = this.#sasl as SaslExchange
    if (response === '*') {
      sasl.abort()
      this.#sasl = null
      return this.#submit(r(501, '5.0.0', 'Authentication aborted'))
    }
    await this.#saslStep(Buffer.from(response, 'base64'))
  }

  async #saslStep(data: Uint8Array | null): Promise<void> {
    const exchange = this.#sasl as SaslExchange
    if (data !== null && data.length > 0) this.#authResponses.push(data)
    let step: Awaited<ReturnType<SaslExchange['step']>>
    try {
      step = await exchange.step(data, this.#conn.signal)
    } catch (err) {
      this.#sasl = null
      this.#log.error(`AUTH ${this.#authMechanism} failed: ${(err as Error).message}`)
      return this.#submit(r(454, '4.7.0', 'Temporary authentication failure'))
    }
    if (step.type === 'challenge') return this.#submit(r(334, undefined, b64(step.data)))
    this.#sasl = null
    if (step.type === 'failure') {
      this.#log.notice(`AUTH ${this.#authMechanism} failed: ${step.reason}`)
      if (step.reason === 'temporary') return this.#submit(r(454, '4.7.0', 'Temporary authentication failure'))
      return this.#submit(r(535, '5.7.8', 'Authentication failed'))
    }
    if (step.data !== undefined && step.data.length > 0) {
      // RFC 4954 §4: additional data with success goes in a 334; the client answers with an empty line
      this.#saslDone = step.identity
      return this.#submit(r(334, undefined, b64(step.data)))
    }
    await this.#authenticated(step.identity)
  }

  async #authenticated(identity: AuthIdentity): Promise<void> {
    const s = this.session
    const out = await this.#rt.kernel.decide('auth', s, identity)
    if (out.decision && out.decision.action !== 'accept') {
      const m = mapReply('helo', out.decision)
      this.#record('auth', out.decision, out.decidedBy, m.reply)
      return this.#submit(m.reply as Reply, m.close ? 'close' : undefined)
    }
    s.auth = identity
    this.#submitter = null
    s.credentials = credentialProbe(identity.username, this.#authMechanism, this.#authResponses)
    this.#authResponses = []
    s.setRelaying(true)
    s.notes.legacy.auth_user = identity.username
    s.notes.legacy.auth_method = identity.mechanism
    this.#log.notice(`AUTH ${identity.mechanism} user=${identity.username} succeeded`)
    this.#submit(r(235, '2.7.0', 'Authentication successful'))
  }

  /** Postfix XCLIENT (XCLIENT_README): a trusted proxy replaces what we know about the client, then a new greeting. */
  async #xclient(rest: string): Promise<void> {
    const s = this.session
    const allowed = this.#rt.settings.xclient
    if (allowed === null || !inAddressList(allowed, s.remote.ip)) {
      return this.#unrecognized('XCLIENT', rest)
    }
    const parsed = parseXclient(rest)
    if ('error' in parsed) return this.#submit(r(501, '5.5.4', `XCLIENT ${parsed.error}`))
    const a = parsed.attributes
    await this.#resetTransaction()
    if (a.addr !== undefined) {
      s.state.proxy = { allowed: true, ip: s.remote.ip, type: 'xclient', timer: null }
      s.remote.ip = a.addr
      s.remote.host = null
      s.remote.info = null
      // the proxy's loopback/private flags must not carry over to the client it speaks for;
      // locality across hops is sticky-false (v3 #3652)
      const client = remoteState(a.addr, s.remote.port)
      s.remote.is_local = client.is_local
      s.remote.is_private = client.is_private
      s.remote.every_hop_local = s.remote.every_hop_local && client.is_local
    }
    if (a.port !== undefined) s.remote.port = a.port
    if (a.name !== undefined) s.remote.host = a.name
    if (a.helo !== undefined) s.state.hello = { verb: a.proto === 'SMTP' ? 'HELO' : 'EHLO', host: a.helo }
    if (a.login !== undefined) s.notes.legacy.auth_user = a.login
    this.#log.info(
      `XCLIENT applied: ${Object.entries(a)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')}`,
    )
    this.#submit(r(220, undefined, ...this.#greeting()))
  }
}
