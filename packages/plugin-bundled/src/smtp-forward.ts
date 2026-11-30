import {
  type Address,
  type Logger,
  type Reply,
  reject,
  type CertStore,
  type HookCtx,
  type MessageBody,
  type StandardSchemaV1,
  tempfail,
} from '@haraka/core'
import type { SmtpHooks } from '@haraka/smtp'
import { SmtpClient, SmtpFailure, socketDialer } from '@haraka/outbound'
import { definePlugin } from './define.ts'

/** One route: `[main]`, or a `[domain]` / `[user@domain]` section with `[main]` filling the keys it leaves out. */
export interface ForwardRoute {
  readonly host: string
  readonly port: number
  readonly enable_tls: boolean
  readonly enable_outbound: boolean
  readonly auth_user: string
  readonly auth_pass: string
}

export interface ForwardConfig {
  readonly main: ForwardRoute & {
    readonly check_sender: boolean
    readonly check_recipient: boolean
    readonly one_message_per_rcpt: boolean
    readonly domain_selector: 'rcpt_to' | 'mail_from'
    readonly connect_timeout: number
  }
  readonly tls: {
    readonly rejectUnauthorized: boolean
    readonly minVersion?: 'TLSv1.2' | 'TLSv1.3'
    readonly no_tls_hosts: readonly string[]
    readonly force_tls_hosts: readonly string[]
  }
  readonly routes: ReadonlyMap<string, ForwardRoute>
}

const bool = (v: unknown, fallback: boolean) =>
  v === undefined || v === '' ? fallback : /^(true|yes|ok|enabled|on|1)$/i.test(String(v))
const str = (v: unknown) => (v === undefined || v === '' ? undefined : String(v))
const list = (v: unknown): readonly string[] => (Array.isArray(v) ? v.map(String) : v === undefined ? [] : [String(v)])

function route(section: Record<string, unknown>, base: ForwardRoute): ForwardRoute {
  return {
    host: str(section.host) ?? base.host,
    port: section.port === undefined ? base.port : Number(section.port),
    enable_tls: bool(section.enable_tls, base.enable_tls),
    enable_outbound: bool(section.enable_outbound, base.enable_outbound),
    auth_user: str(section.auth_user) ?? base.auth_user,
    auth_pass: str(section.auth_pass) ?? base.auth_pass,
  }
}

/**
 * smtp_forward.ini as v3 read it: `[main]` keys may also sit at the top (haraka-config puts them in main), `[tls]`
 * overrides, and every other section is a per-domain (or per-address) route.
 */
export const forwardSchema: StandardSchemaV1<unknown, ForwardConfig> = {
  '~standard': {
    version: 1,
    vendor: 'haraka',
    validate(input) {
      const ini = (input ?? {}) as Record<string, Record<string, unknown>>
      const m = ini.main ?? {}
      const t = ini.tls ?? {}
      const port = Number(m.port ?? 25)
      if (!Number.isInteger(port) || port < 1 || port > 65535) return { issues: [{ message: `bad port ${m.port}` }] }
      const main = route(m, {
        host: '',
        port,
        enable_tls: false,
        enable_outbound: false,
        auth_user: '',
        auth_pass: '',
      })
      const routes = new Map<string, ForwardRoute>()
      for (const [name, section] of Object.entries(ini)) {
        if (name !== 'main' && name !== 'tls') routes.set(name.toLowerCase(), route(section, main))
      }
      const minVersion = str(t.minVersion)
      return {
        value: {
          main: {
            ...main,
            check_sender: bool(m.check_sender, false),
            check_recipient: bool(m.check_recipient, false),
            one_message_per_rcpt: bool(m.one_message_per_rcpt, false),
            domain_selector: m.domain_selector === 'mail_from' ? 'mail_from' : 'rcpt_to',
            connect_timeout: Number(m.connect_timeout ?? 30),
          },
          tls: {
            rejectUnauthorized: bool(t.rejectUnauthorized, false),
            ...(minVersion === 'TLSv1.2' || minVersion === 'TLSv1.3' ? { minVersion } : {}),
            no_tls_hosts: list(t.no_tls_hosts),
            force_tls_hosts: list(t.force_tls_hosts),
          },
          routes,
        },
      }
    },
  },
}

/** The route for a transaction (`get_config`): by sender address, then domain (mail_from), or the first recipient's domain. */
export function routeFor(cfg: ForwardConfig, from: Address | null, rcpts: readonly Address[]): ForwardRoute {
  if (cfg.main.domain_selector === 'mail_from') {
    if (from === null) return cfg.main
    return cfg.routes.get(from.address.toLowerCase()) ?? cfg.routes.get(String(from.host).toLowerCase()) ?? cfg.main
  }
  const first = rcpts[0]?.host?.toLowerCase()
  return (first && cfg.routes.get(first)) || cfg.main
}

const nextHop = (r: ForwardRoute) => `${r.host}:${r.port}`

// WHY: a client connection never asks its certificate store; the wire driver reads it only for servers
/* node:coverage ignore next 1 */
const NO_CERTS: CertStore = { name: 'none', lookup: () => Promise.resolve(null) }

type Outcome = { ok: true; reply: Reply } | { ok: false; reply: Reply; temporary: boolean }

const failed = (err: unknown): Outcome => {
  // WHY: anything but an SMTP failure is a bug, which the kernel answers like any plugin crash (4xx)
  /* node:coverage ignore next 1 */
  if (!(err instanceof SmtpFailure)) throw err
  return { ok: false, temporary: err.reply.code < 500, reply: err.reply }
}

/** One downstream session: connect, STARTTLS when asked and offered, AUTH, then each message's transaction. */
async function forward(
  cfg: ForwardConfig,
  r: ForwardRoute,
  envelope: { from: string; rcpts: readonly string[] },
  body: () => ReadableStream<Uint8Array>,
  opts: { helo: string; log: Logger; signal: AbortSignal },
): Promise<Outcome> {
  let client: SmtpClient
  try {
    client = await SmtpClient.connect(
      {
        ip: r.host,
        port: r.port,
        servername: r.host,
        tls: {
          mode: 'starttls',
          certStore: NO_CERTS,
          ...(cfg.tls.minVersion ? { minVersion: cfg.tls.minVersion } : {}),
        },
        connectTimeoutMs: cfg.main.connect_timeout * 1000,
      },
      { helo: opts.helo, mode: 'smtp', timeouts: { greetingMs: 30_000, commandMs: 30_000, dataEndMs: 600_000 } },
      socketDialer,
      opts.log,
      opts.signal,
    )
  } catch (err) {
    return failed(err)
  }
  const out = await session(client, cfg, r, envelope, body).catch(failed)
  void client.quit()
  return out
}

async function session(
  client: SmtpClient,
  cfg: ForwardConfig,
  r: ForwardRoute,
  envelope: { from: string; rcpts: readonly string[] },
  body: () => ReadableStream<Uint8Array>,
): Promise<Outcome> {
  const useTls = r.enable_tls && !cfg.tls.no_tls_hosts.includes(r.host)
  const mustTls = cfg.tls.force_tls_hosts.includes(r.host)
  if ((useTls || mustTls) && client.capabilities.has('STARTTLS')) {
    const tls = await client.starttls()
    if (cfg.tls.rejectUnauthorized && !tls.verified) {
      return {
        ok: false,
        temporary: true,
        reply: { code: 451, enhanced: '4.7.5', lines: [`${r.host}: certificate not verified`] },
      }
    }
  } else if (mustTls) {
    return {
      ok: false,
      temporary: true,
      reply: { code: 451, enhanced: '4.7.4', lines: [`${r.host} does not offer STARTTLS`] },
    }
  }
  if (r.auth_user) await client.auth(r.auth_user, r.auth_pass)
  const batches = cfg.main.one_message_per_rcpt ? envelope.rcpts.map((a) => [a]) : [envelope.rcpts]
  let last: Reply | null = null
  for (const [i, rcpts] of batches.entries()) {
    if (i > 0) await client.reset()
    const res = await client.transaction(
      { from: envelope.from, mailParams: {}, rcpts: rcpts.map((address) => ({ address, params: {} })) },
      body(),
    )
    // v3: the first refused command refuses the whole transaction
    const refused = [res.mail, ...res.rcpts, ...(res.final ? [res.final] : [])].find((x) => x.code >= 400)
    if (refused) return { ok: false, temporary: refused.code < 500, reply: refused }
    last = res.final
  }
  return { ok: true, reply: last as Reply }
}

const LOCAL_SENDER = 'smtp_forward.local_sender'
const NEXT_HOP = 'smtp_forward.next_hop'

/**
 * Native `queue/smtp_forward` (v3 semantics, smtp_forward.ini unchanged): at queue time the transaction goes to the
 * forward host of its route, and the downstream reply becomes ours. `check_sender` refuses a forwarded domain as sender
 * from a client without relaying; `check_recipient` accepts the routed domains and defers recipients whose route
 * differs from the transaction's first ("Split transaction, retry soon"). One connection per transaction.
 */
export function smtpForwardPlugin() {
  return definePlugin<ForwardConfig>({
    name: 'queue/smtp_forward',
    config: { file: 'smtp_forward.ini', schema: forwardSchema },
    hooks: {
      mail(ctx, from) {
        if (!ctx.config.main.check_sender || from.isNull()) return
        if (!ctx.config.routes.has(String(from.host).toLowerCase())) return
        ctx.txn.notes.legacy[LOCAL_SENDER] = true
        if (!ctx.session.relaying) {
          ctx.results.add({ fail: 'mail_from!spoof' })
          return reject(550, '5.7.1', 'Spoofed MAIL FROM')
        }
        ctx.results.add({ pass: 'mail_from' })
      },
      rcpt(ctx, rcpt) {
        const cfg = ctx.config
        if (!cfg.main.check_recipient || rcpt.address.host === null) return
        const notes = ctx.txn.notes.legacy
        if (ctx.session.relaying && notes[LOCAL_SENDER] === true) return { action: 'accept' }
        const r = cfg.routes.get(rcpt.address.host.toLowerCase())
        if (r === undefined) return
        const hop = nextHop(r)
        if (notes[NEXT_HOP] === undefined) notes[NEXT_HOP] = hop
        if (notes[NEXT_HOP] !== hop) {
          ctx.results.add({ pass: 'rcpt_to.split' })
          return tempfail(450, '4.4.0', 'Split transaction, retry soon')
        }
        ctx.results.add({ pass: 'rcpt_to' })
        return { action: 'accept' }
      },
      queue: queueForward,
      queue_outbound: queueForward,
    },
  })
}

type QueueCtx = HookCtx<SmtpHooks<MessageBody>, 'queue', ForwardConfig>

async function queueForward(ctx: QueueCtx) {
  const cfg = ctx.config
  const txn = ctx.txn
  const wants = (txn.notes.legacy.queue as { wants?: string } | undefined)?.wants
  if (wants && wants !== 'smtp_forward') return
  const rcpts = txn.rcpts.filter((r) => r.status === 'accepted').map((r) => r.address)
  const r = routeFor(cfg, txn.mailFrom, rcpts)
  if (ctx.session.relaying && !r.enable_outbound) return
  if (!r.host) return
  ctx.log.info(`forwarding to ${nextHop(r)}`)
  const out = await forward(
    cfg,
    r,
    { from: (txn.mailFrom as Address).address, rcpts: rcpts.map((a) => a.address) },
    () => (txn.body as NonNullable<typeof txn.body>).stream(),
    { helo: ctx.session.local.host, log: ctx.log, signal: ctx.signal },
  )
  const text = out.reply.lines.join(' ')
  if (out.ok) {
    ctx.results.add({ pass: text })
    return { id: String(txn.id), text }
  }
  ctx.results.add({ fail: `${out.reply.code} ${text}` })
  return out.temporary
    ? tempfail(out.reply.code, out.reply.enhanced ?? '4.4.0', out.reply.lines)
    : reject(out.reply.code, out.reply.enhanced ?? '5.0.0', out.reply.lines)
}
