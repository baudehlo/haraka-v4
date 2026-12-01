import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import tls from 'node:tls'

/** Settings of the clients example, read from its config so the scripts and the server never disagree. */
export const repo = path.resolve(import.meta.dirname, '../..')
export const exampleConfig = path.join(import.meta.dirname, 'config')

export const USERS = {
  alice: { user: 'alice@suite.test', pass: 'alice-dev-password' },
  bob: { user: 'bob@suite.test', pass: 'bob-dev-password' },
  operator: { user: 'admin@suite.test', pass: 'admin-dev-password' },
} as const
export type Login = { readonly user: string; readonly pass: string }

/** The standard ports `standard-ports.sh on` redirects to the 58xxx listeners (iOS Mail syncs IMAPS only on 993). */
const STANDARD = { imaps: 993, submissions: 465, submission: 587, pop3s: 995, managesieve: 4190 } as const

/** The mail ports clients are told about: the standard ones once `standard-ports.sh on` marked the work dir. */
export function advertisedPorts(t: Target): typeof ports | (typeof ports & typeof STANDARD) {
  return t.mode === 'tailnet' && fs.existsSync(path.join(t.work, 'standard-ports')) ? { ...ports, ...STANDARD } : ports
}

export const MAILPIT = { container: 'c-clients-mailpit', smtp: 58525, ui: 58825 } as const

const ini = (file: string, section: string, key: string): string => {
  const text = fs.readFileSync(path.join(exampleConfig, file), 'utf8')
  let current = ''
  for (const line of text.split('\n')) {
    const head = /^\[(.+)\]\s*$/.exec(line)
    if (head) current = head[1] as string
    const kv = /^([\w.]+)\s*=\s*(.*)$/.exec(line)
    if (kv && current === section && kv[1] === key) return (kv[2] as string).trim()
  }
  throw new Error(`${file} [${section}] ${key} is not set`)
}
const portOf = (address: string) => Number(address.slice(address.lastIndexOf(':') + 1))

export const host = fs.readFileSync(path.join(exampleConfig, 'me'), 'utf8').trim()
/** The Tailscale addresses every client-facing listener binds (http.ini, smtp.ini, imap.ini, ...). */
export const tailnetIps = ini('http.ini', 'main', 'host')
export const ports = {
  https: Number(ini('http.ini', 'main', 'port')),
  imaps: portOf(ini('imap.ini', 'listener', 'imaps')),
  imap: portOf(ini('imap.ini', 'listener', 'imap')),
  pop3s: portOf(ini('pop3.ini', 'listener', 'pop3s')),
  submissions: Number(ini('smtp.ini', 'listener:submissions', 'port')),
  submission: Number(ini('smtp.ini', 'listener:submission', 'port')),
  mx: Number(ini('smtp.ini', 'listener:mx', 'port')),
  managesieve: Number(ini('managesieve.ini', 'listener:managesieve', 'port')),
}

/**
 * Where the scripts reach the server. `tailnet`: the Tailscale name and its real certificate. `local`: the same config
 * bound to loopback (`--local`) with a self-signed certificate for the name and `localhost`.
 */
export interface Target {
  readonly mode: 'tailnet' | 'local'
  /** The work directory: data, logs and certificates. */
  readonly work: string
  /** The config directory the server runs with. */
  readonly configDir: string
  /** Host name the scripts connect to; TLS checks the certificate against it. */
  readonly connect: string
  readonly base: string
  readonly certFile: string
  readonly keyFile: string
  readonly logFile: string
}

export function target(local: boolean): Target {
  const work = path.join(repo, '.work', local ? 'clients-local' : 'clients')
  const connect = local ? 'localhost' : host
  return {
    mode: local ? 'local' : 'tailnet',
    work,
    configDir: local ? path.join(work, 'config') : exampleConfig,
    connect,
    base: `https://${connect}:${ports.https}`,
    certFile: path.join(work, 'tls', `${host}.crt`),
    keyFile: path.join(work, 'tls', `${host}.key`),
    logFile: path.join(work, 'haraka.log'),
  }
}

/** A local run trusts its self-signed certificate for fetch, tsdav and the TLS sockets of this process. */
export function trustLocalCert(t: Target): void {
  if (t.mode === 'local') {
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), fs.readFileSync(t.certFile, 'utf8')])
  }
}

export const basic = (l: Login) => `Basic ${Buffer.from(`${l.user}:${l.pass}`).toString('base64')}`

/**
 * A line-based client for SMTP, IMAP, POP3 and ManageSieve: `send` writes a line and resolves with the lines read up
 * to `until`; `starttls` upgrades in place.
 */
export class LineClient {
  #socket: net.Socket | tls.TLSSocket
  #buf = ''
  #lines: string[] = []
  #wake: (() => void) | null = null

  private constructor(socket: net.Socket | tls.TLSSocket) {
    this.#socket = socket
    this.#attach(socket)
  }

  #attach(socket: net.Socket | tls.TLSSocket): void {
    socket.setEncoding('utf8')
    socket.on('data', (d: string) => {
      this.#buf += d
      let i = this.#buf.indexOf('\n')
      while (i >= 0) {
        this.#lines.push(this.#buf.slice(0, i).replace(/\r$/, ''))
        this.#buf = this.#buf.slice(i + 1)
        i = this.#buf.indexOf('\n')
      }
      this.#wake?.()
    })
    socket.on('error', () => undefined)
  }

  static async open(t: Target, port: number, secure: boolean): Promise<LineClient> {
    const socket = secure
      ? tls.connect({ host: t.connect, port, servername: host })
      : net.connect({ host: t.connect, port })
    await new Promise((resolve, reject) =>
      socket.once(secure ? 'secureConnect' : 'connect', resolve).once('error', reject),
    )
    return new LineClient(socket)
  }

  /** Lines up to and including the first that matches `until` (10 s at most). */
  async read(until: RegExp, ms = 10_000): Promise<string[]> {
    const out: string[] = []
    const deadline = Date.now() + ms
    for (;;) {
      const line = this.#lines.shift()
      if (line !== undefined) {
        out.push(line)
        if (until.test(line)) return out
        continue
      }
      if (Date.now() > deadline) throw new Error(`timeout waiting for ${until} after ${JSON.stringify(out)}`)
      await new Promise<void>((resolve) => {
        this.#wake = resolve
        setTimeout(resolve, 200)
      })
    }
  }

  async send(line: string, until: RegExp, ms?: number): Promise<string[]> {
    this.#socket.write(`${line}\r\n`)
    return this.read(until, ms)
  }

  write(raw: string): void {
    this.#socket.write(raw)
  }

  async starttls(): Promise<void> {
    const secure = tls.connect({ socket: this.#socket as net.Socket, servername: host })
    await new Promise((resolve, reject) => secure.once('secureConnect', resolve).once('error', reject))
    this.#socket = secure
    this.#attach(secure)
  }

  close(): void {
    this.#socket.destroy()
  }
}

const smtpReply = /^\d{3} /

/** One message over submission (implicit TLS, AUTH PLAIN), or over the loopback MX without AUTH. */
export async function sendMail(
  t: Target,
  opts: { from: string; to: string[]; raw: string; login?: Login; port?: number },
): Promise<string> {
  const port = opts.port ?? ports.submissions
  // the MX listens on loopback only
  const c = await LineClient.open(opts.login ? t : { ...t, connect: '127.0.0.1' }, port, opts.login !== undefined)
  try {
    await c.read(smtpReply)
    await c.send(`EHLO clients.test`, smtpReply)
    if (opts.login) {
      const plain = Buffer.from(`\0${opts.login.user}\0${opts.login.pass}`).toString('base64')
      expectCode(await c.send(`AUTH PLAIN ${plain}`, smtpReply), '235')
    }
    expectCode(await c.send(`MAIL FROM:<${opts.from}>`, smtpReply), '250')
    for (const rcpt of opts.to) expectCode(await c.send(`RCPT TO:<${rcpt}>`, smtpReply), '250')
    expectCode(await c.send('DATA', smtpReply), '354')
    const body = opts.raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')
    const done = await c.send(`${body}\r\n.`, smtpReply)
    expectCode(done, '250')
    await c.send('QUIT', smtpReply)
    return (done.at(-1) as string).slice(4)
  } finally {
    c.close()
  }
}

export function expectCode(lines: string[], code: string): void {
  const last = lines.at(-1) ?? ''
  if (!last.startsWith(code)) throw new Error(`expected ${code}, got ${lines.join(' | ')}`)
}

export function message(opts: { from: string; to: string; subject: string; body: string; extra?: string }): string {
  return [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: ${opts.subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@clients.test>`,
    'MIME-Version: 1.0',
    opts.extra ?? 'Content-Type: text/plain; charset=utf-8',
    '',
    opts.body,
  ].join('\r\n')
}
