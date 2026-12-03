import type { CertStore, Logger, Reply } from '@haraka/core'
import { SmtpClient, SmtpFailure, socketDialer } from '@haraka/outbound'
import type { ForwardConfig, ForwardRoute } from './smtp-forward.ts'

// WHY: a client connection never asks its certificate store; the wire driver reads it only for servers
/* node:coverage ignore next 1 */
const NO_CERTS: CertStore = { name: 'none', lookup: () => Promise.resolve(null) }

export type Outcome = { ok: true; reply: Reply } | { ok: false; reply: Reply; temporary: boolean }

export const failed = (err: unknown): Outcome => {
  // WHY: anything but an SMTP failure is a bug, which the kernel answers like any plugin crash (4xx)
  /* node:coverage ignore next 1 */
  if (!(err instanceof SmtpFailure)) throw err
  return { ok: false, temporary: err.reply.code < 500, reply: err.reply }
}

const refusal = (code: number, enhanced: '4.7.4' | '4.7.5', text: string): Outcome => ({
  ok: false,
  temporary: true,
  reply: { code, enhanced, lines: [text] },
})

/**
 * A downstream session ready for MAIL (smtp_forward, smtp_proxy): connect, STARTTLS when the route asks and the peer
 * offers it (`[tls]` rejectUnauthorized, no_tls_hosts, force_tls_hosts as in v3), then AUTH. A refusal comes back as
 * an Outcome and the connection is closed. `signal` ends the connection with it: smtp_forward passes the phase's;
 * smtp_proxy's connection outlives its phase.
 */
export async function openDownstream(
  cfg: ForwardConfig,
  r: ForwardRoute,
  opts: { helo: string; log: Logger; signal?: AbortSignal },
): Promise<SmtpClient | Outcome> {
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
  const ready = await prepare(client, cfg, r).catch(failed)
  if (ready === null) return client
  void client.quit()
  return ready
}

async function prepare(client: SmtpClient, cfg: ForwardConfig, r: ForwardRoute): Promise<Outcome | null> {
  const useTls = r.enable_tls && !cfg.tls.no_tls_hosts.includes(r.host)
  const mustTls = cfg.tls.force_tls_hosts.includes(r.host)
  if ((useTls || mustTls) && client.capabilities.has('STARTTLS')) {
    // v3 #3676: a peer that refuses STARTTLS still takes mail in cleartext, unless TLS is required (AUTH needs TLS)
    const tls = await client.starttls().catch((err: unknown) => {
      if (err instanceof SmtpFailure && err.stage === 'starttls' && err.remote) return null
      throw err
    })
    if (tls === null) {
      if (mustTls) return refusal(451, '4.7.4', `${r.host} refused STARTTLS`)
    } else if (cfg.tls.rejectUnauthorized && !tls.verified) {
      return refusal(451, '4.7.5', `${r.host}: certificate not verified`)
    }
  } else if (mustTls) {
    return refusal(451, '4.7.4', `${r.host} does not offer STARTTLS`)
  }
  if (r.auth_user) await client.auth(r.auth_user, r.auth_pass, { cleartext: !useTls && !mustTls })
  return null
}
