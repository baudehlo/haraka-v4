import os from 'node:os'
import { type ConfigLoader, type Infer, schema } from '@haraka/config'
import { HarakaError, type ListenerName, type LogFormat, type LogLevel } from '@haraka/core'

/** `smtp.ini [main]` and the sections every listener shares (00 §3.2.6, v3 smtp.ini + connection.ini). */
export const smtpShape = {
  main: {
    /** 0: one process (the default for small installs); N: N workers; `cpus`: one per CPU (00 §3.2.6). */
    nodes: 'string=0',
    /** Graceful drain on SIGTERM: sessions get this long to finish. */
    drain_timeout: 'duration=30s',
    max_message_bytes: 'bytes=25MB',
    max_received: 'int=100',
    banner: 'string=ESMTP Haraka v4 ready',
    /** v3 `rcpt_to.in_host_list` without the plugin: domains accepted when no directory service is installed. */
    host_list: 'list=',
    /** Plugin phase deadline (v3 `plugin_timeout`). */
    plugin_timeout: 'duration=30s',
    /** The protocol bare-LF rule (2026 smuggling defence): reject, or normalise to CRLF. */
    bare_lf: 'enum:reject|normalise=reject',
    max_errors: 'int=10',
    early_talker_delay: 'duration=0ms',
    idle_timeout: 'duration=5m',
    /** Recent transactions `haraka explain` can still show after their session ended (00 §6). */
    explain_keep: 'int=10000',
  },
  headers: {
    add_received: 'bool=true',
    clean_auth_results: 'bool=true',
  },
  xclient: {
    /** CIDRs allowed to send XCLIENT; empty disables it. */
    hosts: 'list=',
  },
} as const

export type SmtpConfig = Infer<typeof smtpShape>
export const smtpSchema = schema(smtpShape)

/** One `[listener:<name>]` section of smtp.ini. */
export const listenerShape = {
  host: 'string=0.0.0.0',
  port: 'int',
  /** `starttls` needs a certificate (tls.ini); `implicit` is RFC 8314 (465). */
  tls: 'enum:none|starttls|implicit=starttls',
  /** `required`: submission (RFC 6409); `none` hides AUTH. */
  auth: 'enum:none|optional|required=optional',
  proxy: 'bool=false',
  proxy_trusted: 'list=',
} as const

export type ListenerConfig = Infer<typeof listenerShape> & { readonly name: ListenerName }
const listenerSchema = schema(listenerShape)

export const tlsShape = {
  main: {
    /** PEM files, relative to the config dir. */
    key: 'string=tls_key.pem',
    cert: 'string=tls_cert.pem',
    min_version: 'enum:TLSv1.2|TLSv1.3=TLSv1.2',
  },
} as const
export const tlsSchema = schema(tlsShape)

export const httpShape = {
  main: {
    enabled: 'bool=true',
    host: 'string=127.0.0.1',
    port: 'int=8080',
    tls: 'bool=false',
  },
  admin: {
    /** Bearer token for `operator` routes (/api/v1). Empty: operator routes answer only on loopback. */
    token: 'secret?',
  },
} as const
export const httpSchema = schema(httpShape)

/** `queue.ini`: the FS queue store (00 §3.2.7); a v3 queue directory is read in place. */
export const queueShape = {
  main: {
    /** Relative to the install root. Daemon default `queue` (v3's place); library mode: no queue unless set. */
    dir: 'string?',
    /** Off only for benchmarks and tests: an acknowledged message may be lost on power failure. */
    fsync: 'bool=true',
  },
} as const
export const queueSchema = schema(queueShape)

export const logShape = {
  main: {
    level: 'enum:data|protocol|debug|info|notice|warn|error|crit|alert|emerg=info',
    format: 'enum:text|json|logfmt=text',
    timestamps: 'bool=false',
  },
} as const
export const logSchema = schema(logShape)
export type LogConfig = { readonly level: LogLevel; readonly format: LogFormat; readonly timestamps: boolean }

const DEFAULT_LISTENERS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  smtp: { port: 25, auth: 'optional' },
}

/**
 * The `[listener:<name>]` sections of smtp.ini. None: one `smtp` listener on port 25 (v3's default). The section
 * names are the listener names config/plugins scopes to (`[listener:submission]`).
 */
export async function readListeners(loader: ConfigLoader): Promise<readonly ListenerConfig[]> {
  const raw = ((await loader.raw('smtp.ini', 'ini')) ?? {}) as Record<string, unknown>
  const sections = Object.entries(raw).filter(([k]) => k.startsWith('listener:'))
  const entries = sections.length
    ? sections.map(([k, v]) => [k.slice('listener:'.length), v] as const)
    : Object.entries(DEFAULT_LISTENERS)
  const out: ListenerConfig[] = []
  for (const [name, section] of entries) {
    const result = await listenerSchema['~standard'].validate(section)
    if (result.issues) {
      const why = result.issues.map((i) => `${(i.path ?? []).join('.')}: ${i.message}`).join('; ')
      throw new HarakaError('CONFIG_INVALID', `smtp.ini [listener:${name}]: ${why}`)
    }
    out.push({ ...(result.value as Infer<typeof listenerShape>), name: name as ListenerName })
  }
  return out
}

/** `config/me`, else the host name (v3). */
export async function readMe(loader: ConfigLoader): Promise<string> {
  const me = (await loader.raw('me', 'value')) as string | null | undefined
  return typeof me === 'string' && me.trim() !== '' ? me.trim() : os.hostname()
}

/** `config/services`: which service factories to compose, in order (like config/plugins). */
export async function readServices(loader: ConfigLoader): Promise<readonly string[]> {
  const list = (await loader.raw('services', 'list')) as readonly string[] | null | undefined
  return list?.length ? list : ['smtp']
}

/** `nodes` → worker count: `0` single process, `cpus` one per CPU. */
export function workerCount(nodes: string): number {
  if (nodes === 'cpus') return os.availableParallelism()
  const n = Number(nodes)
  if (!Number.isInteger(n) || n < 0)
    throw new HarakaError('CONFIG_INVALID', `smtp.ini nodes must be 0, N or cpus, not ${nodes}`)
  return n
}
