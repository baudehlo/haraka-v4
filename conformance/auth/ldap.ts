import { execFile } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'
import { Client } from 'ldapts'
import { docker, runDetached } from '../lib/docker.ts'

const exec = promisify(execFile)
const FIXTURES = path.join(import.meta.dirname, 'ldap')
const IMAGE = 'osixia/openldap:1.5.0'
/** The ports the s-auth LDAP tests may bind on 127.0.0.1. */
const PORTS = { first: 24100, last: 24199 }

export const LDAP_BASE_DN = 'dc=example,dc=com'
export const LDAP_ADMIN_DN = `cn=admin,${LDAP_BASE_DN}`
export const LDAP_ADMIN_PASSWORD = 'admin-secret'

export interface LdapServer {
  readonly name: string
  /** Plain LDAP; the server also offers StartTLS here, with a self-signed certificate. */
  readonly url: string
  readonly ldapsUrl: string
  /** Stops the server without removing it, so a test sees it unavailable. */
  pause(): Promise<void>
  unpause(): Promise<void>
  stop(): Promise<void>
}

const ENV = [
  'LDAP_ORGANISATION=Example',
  'LDAP_DOMAIN=example.com',
  `LDAP_ADMIN_PASSWORD=${LDAP_ADMIN_PASSWORD}`,
  'LDAP_TLS_VERIFY_CLIENT=never',
].flatMap((e) => ['-e', e])

const publish = (port: number) => ['-p', `127.0.0.1:${port}:389`, '-p', `127.0.0.1:${port + 1}:636`]

async function until(what: string, probe: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await probe())) {
    if (Date.now() > deadline) throw new Error(`openldap: timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 250))
  }
}

async function bindsAsAdmin(url: string): Promise<boolean> {
  const client = new Client({ url, connectTimeout: 1_000, timeout: 1_000 })
  try {
    await client.bind(LDAP_ADMIN_DN, LDAP_ADMIN_PASSWORD)
    await client.unbind()
    return true
  } catch {
    return false
  }
}

/** A random port pair in the range; another container may already hold one. */
async function publishOnFreePort(name: string, bin: string): Promise<{ port: number; stop(): Promise<void> }> {
  for (let attempt = 1; ; attempt++) {
    const port = randomInt(PORTS.first, PORTS.last)
    try {
      return {
        port,
        ...(await runDetached(name, [...publish(port), ...ENV, '-v', `${FIXTURES}:/seed:ro`, IMAGE], bin)),
      }
    } catch (err) {
      await docker(['rm', '-f', name], bin).catch(() => '')
      if (attempt === 10 || !/port is already allocated/.test(String(err))) throw err
    }
  }
}

/**
 * A throwaway OpenLDAP, run only as a black-box container (07 §10a.3), seeded from `ldap/*.ldif` with the image's own
 * `ldapadd`. The image bootstraps on a temporary slapd first, so seeding waits for its final process.
 */
export async function startOpenLdap(bin = 'docker', timeoutMs = 60_000): Promise<LdapServer> {
  const name = `haraka-v4-s-auth-ldap-${randomBytes(4).toString('hex')}`
  const { port, stop } = await publishOnFreePort(name, bin)
  const url = `ldap://127.0.0.1:${port}`
  try {
    await until(
      'the final slapd',
      async () => {
        const { stdout, stderr } = await exec(bin, ['logs', name])
        return `${stdout}${stderr}`.includes('Running /container/run/process/slapd/run')
      },
      timeoutMs,
    )
    await until('an admin bind', () => bindsAsAdmin(url), timeoutMs)
    await docker(['exec', name, 'ldapadd', '-Y', 'EXTERNAL', '-Q', '-H', 'ldapi:///', '-f', '/seed/schema.ldif'], bin)
    await docker(
      [
        'exec',
        name,
        'ldapadd',
        '-x',
        '-H',
        'ldap://localhost',
        '-D',
        LDAP_ADMIN_DN,
        '-w',
        LDAP_ADMIN_PASSWORD,
        '-f',
        '/seed/seed.ldif',
      ],
      bin,
    )
  } catch (err) {
    await stop()
    throw err
  }
  return {
    name,
    url,
    ldapsUrl: `ldaps://127.0.0.1:${port + 1}`,
    pause: async () => void (await docker(['pause', name], bin)),
    unpause: async () => void (await docker(['unpause', name], bin)),
    stop,
  }
}
