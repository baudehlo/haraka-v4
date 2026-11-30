import {
  Authenticator,
  createSaslService,
  type DirectoryBackend,
  loginMechanism,
  type Principal,
  plainMechanism,
  saslServiceRef,
} from '@haraka/auth'
import type { Logger, PrincipalId, SetupEnv, StandardSchemaV1 } from '@haraka/core'
import { SmtpClient } from '@haraka/outbound'
import { definePlugin } from './define.ts'
import { openDownstream } from './downstream.ts'
import type { ForwardConfig } from './smtp-forward.ts'

/** `host[:port]` → host and port (25), IPv6 in brackets, as haraka-net-utils Endpoint parsed them. */
export function parseHost(text: string): { host: string; port: number } {
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(text) ?? /^([^:]+)(?::(\d+))?$/.exec(text)
  return m ? { host: m[1] as string, port: m[2] === undefined ? 25 : Number(m[2]) } : { host: text, port: 25 }
}

const split = (v: unknown) =>
  String(v ?? '')
    .split(/[,; ]+/)
    .filter(Boolean)

/**
 * Tries `user`/`password` with AUTH on each host in turn; a host that cannot be reached or does not answer moves on to
 * the next, a refusal is final. STARTTLS when the host offers it, not required (v3).
 */
export async function proxyAuth(
  hosts: readonly string[],
  user: string,
  password: string,
  log: Logger,
): Promise<boolean> {
  for (const text of hosts) {
    const { host, port } = parseHost(text)
    const cfg: ForwardConfig = {
      main: {
        host,
        port,
        enable_tls: true,
        enable_outbound: false,
        auth_user: user,
        auth_pass: password,
        check_sender: false,
        check_recipient: false,
        one_message_per_rcpt: false,
        domain_selector: 'rcpt_to',
        connect_timeout: 30,
      },
      tls: { rejectUnauthorized: false, no_tls_hosts: [], force_tls_hosts: [] },
      routes: new Map(),
    }
    const out = await openDownstream(cfg, cfg.main, { helo: 'auth-proxy', log })
    if (out instanceof SmtpClient) {
      void out.quit()
      return true
    }
    if (!out.ok && !out.temporary) return false
  }
  return false
}

const principal = (user: string): Principal => ({
  id: `proxy:${user}` as PrincipalId,
  kind: 'individual',
  name: user,
  tenant: null,
  account: null,
  emails: [],
  disabled: false,
})

/** A directory that knows a login when `hostsFor` names hosts for it and checks its password there. */
export function proxyDirectory(hostsFor: (user: string) => readonly string[], log: Logger): DirectoryBackend {
  return {
    name: 'auth_proxy',
    capabilities: { write: false, scram: false, appPasswords: false, groups: false },
    principal: async (p) => (hostsFor(p.slice(6)).length ? principal(p.slice(6)) : null),
    lookup: async (login) => (hostsFor(login).length ? principal(login) : null),
    resolveAddress: async () => ({ type: 'unknown' }),
    domain: async () => null,
    async verifyPassword(p, password) {
      const user = p.slice(6)
      const hosts = hostsFor(user)
      // v3: the full user@domain first, then the local part
      let ok = await proxyAuth(hosts, user, password, log)
      if (!ok && user.includes('@')) ok = await proxyAuth(hosts, user.slice(0, user.lastIndexOf('@')), password, log)
      return { ok, credential: 'password' }
    },
  }
}

function provide(
  env: { log: Logger; provideService: (ref: typeof saslServiceRef, s: never) => void },
  d: DirectoryBackend,
) {
  const auth = new Authenticator({ directory: d, log: env.log })
  env.provideService(
    saslServiceRef,
    createSaslService({ authenticator: auth, mechanisms: [plainMechanism(auth), loginMechanism(auth)] }) as never,
  )
}

type Domains = ReadonlyMap<string, readonly string[]>

/** auth_proxy.ini `[domains] domain = host[:port] …`. */
export const authProxySchema: StandardSchemaV1<unknown, Domains> = {
  '~standard': {
    version: 1,
    vendor: 'haraka',
    validate(input) {
      const domains = ((input ?? {}) as Record<string, Record<string, unknown>>).domains ?? {}
      return { value: new Map(Object.entries(domains).map(([d, h]) => [d.toLowerCase(), split(h)])) }
    },
  },
}

/**
 * Native `auth/auth_proxy`: a login `user@domain` is checked by AUTH PLAIN/LOGIN against the hosts auth_proxy.ini lists
 * for its domain. Provides the SASL service; PLAIN and LOGIN after TLS, as v3.
 */
export const authProxyPlugin = definePlugin<Domains>({
  name: 'auth/auth_proxy',
  config: { file: 'auth_proxy.ini', schema: authProxySchema },
  setup(env) {
    const domains = env.config
    const hostsFor = (user: string) => domains.get(user.slice(user.lastIndexOf('@') + 1).toLowerCase()) ?? []
    provide(
      env as never,
      proxyDirectory((u) => (u.includes('@') ? hostsFor(u) : []), env.log),
    )
  },
})

/** smtp_bridge.ini `[main] host`, `port`. */
export const authBridgeSchema: StandardSchemaV1<unknown, readonly string[]> = {
  '~standard': {
    version: 1,
    vendor: 'haraka',
    validate(input) {
      const main = ((input ?? {}) as Record<string, Record<string, unknown>>).main ?? {}
      return { value: main.host ? [`${main.host}:${main.port ?? 25}`] : [] }
    },
  },
}

/** Native `auth/auth_bridge`: every login is checked by AUTH against smtp_bridge.ini's host. */
export const authBridgePlugin = definePlugin<readonly string[]>({
  name: 'auth/auth_bridge',
  config: { file: 'smtp_bridge.ini', schema: authBridgeSchema },
  setup(env) {
    const hosts = env.config
    provide(
      env as never,
      proxyDirectory(() => hosts, env.log),
    )
  },
})
