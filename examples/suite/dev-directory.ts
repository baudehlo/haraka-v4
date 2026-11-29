import fs from 'node:fs'
import path from 'node:path'
import type { AccountId, AuthIdentity, DomainName, PrincipalId } from '@haraka/core'
import {
  type AddressResolution,
  type DirectoryBackend,
  directoryServiceRef,
  type Principal,
  type SaslExchange,
  type SaslService,
  saslServiceRef,
} from '@haraka/auth'
import type { HarakaService, ServiceContext } from 'haraka'

interface Accounts {
  readonly domains: readonly string[]
  readonly accounts: readonly {
    readonly login: string
    readonly password: string
    readonly aliases?: readonly string[]
  }[]
}

/**
 * DEV ONLY: a directory and PLAIN/LOGIN SASL from config/accounts.json, with plaintext passwords, so the suite runs
 * end to end before the real directory (s-auth) is installed. Replace this line in config/services with @haraka/auth.
 */
export async function service(ctx: ServiceContext): Promise<HarakaService> {
  const file = path.join(ctx.root ?? process.cwd(), 'config', 'accounts.json')
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Accounts
  const principals = new Map<string, Principal & { password: string }>()
  const aliases = new Map<string, string>()
  for (const a of data.accounts) {
    const login = a.login.toLowerCase()
    principals.set(login, {
      id: login as PrincipalId,
      kind: 'individual',
      name: login,
      tenant: null,
      account: login as AccountId,
      emails: [login, ...(a.aliases ?? [])],
      disabled: false,
      password: a.password,
    })
    for (const alias of a.aliases ?? []) aliases.set(alias.toLowerCase(), login)
  }
  const domains = new Set(data.domains.map((d) => d.toLowerCase()))
  const resolve = async (address: string): Promise<AddressResolution> => {
    const lower = address.toLowerCase()
    const [local = '', domain = ''] = lower.split('@')
    const [user = '', detail] = local.split('+')
    const target = aliases.get(lower) ?? `${user}@${domain}`
    const p = principals.get(target)
    if (p === undefined) return { type: 'unknown' }
    return { type: 'principal', principal: p, detail: detail ?? null }
  }
  const directory: DirectoryBackend = {
    name: 'dev-accounts.json',
    capabilities: { write: false, scram: false, appPasswords: false, groups: false },
    principal: async (id) => principals.get(id) ?? null,
    lookup: async (login) => principals.get(login.toLowerCase()) ?? null,
    resolveAddress: resolve,
    domain: async (name) =>
      domains.has(name.toLowerCase()) ? { name: name as DomainName, tenant: null, kind: 'local' } : null,
    verifyPassword: async (id, password) => ({ ok: principals.get(id)?.password === password, credential: 'password' }),
  }
  const identity = (p: Principal, mechanism: string): AuthIdentity => ({
    principal: p.id,
    account: p.account,
    username: p.name,
    authzid: null,
    mechanism,
    credential: 'password',
    tenant: null,
    domain: (p.name.split('@')[1] ?? null) as DomainName | null,
  })
  const check = (user: string, pass: string, mechanism: string) => {
    const p = principals.get(user.toLowerCase())
    return p !== undefined && p.password === pass
      ? ({ type: 'success', identity: identity(p, mechanism) } as const)
      : ({ type: 'failure', reason: 'bad-credentials' } as const)
  }
  const sasl: SaslService = {
    mechanisms: () => ['PLAIN', 'LOGIN'],
    start(mechanism): SaslExchange | null {
      if (mechanism === 'PLAIN') {
        return {
          async step(r) {
            if (r === null) return { type: 'challenge', data: new Uint8Array(0) }
            const [, user = '', pass = ''] = Buffer.from(r).toString().split('\0')
            return check(user, pass, 'PLAIN')
          },
          abort: () => undefined,
        }
      }
      if (mechanism !== 'LOGIN') return null
      let user: string | null = null
      return {
        async step(r) {
          if (r === null) return { type: 'challenge', data: Buffer.from('Username:') }
          if (user === null) {
            user = Buffer.from(r).toString()
            return { type: 'challenge', data: Buffer.from('Password:') }
          }
          return check(user, Buffer.from(r).toString(), 'LOGIN')
        },
        abort: () => undefined,
      }
    },
    async verifyPassword(username, password) {
      const r = check(username, password, 'LOGIN')
      return r.type === 'success' ? { ok: true, identity: r.identity } : { ok: false, reason: 'bad-credentials' }
    },
  }
  ctx.log.warn(`dev directory: ${principals.size} accounts from ${file} (plaintext passwords; dev only)`)
  return {
    name: 'dev-directory',
    provides: [
      { ref: directoryServiceRef, impl: directory },
      { ref: saslServiceRef, impl: sasl },
    ],
  }
}
