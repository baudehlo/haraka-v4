import net from 'node:net'
import tls from 'node:tls'
import { count, type RawStats } from './stats.ts'

export interface LoadOptions {
  host: string
  port: number
  /** concurrent sessions */
  conns: number
  /** transactions per session before QUIT; 0 = connect, EHLO, QUIT */
  msgs: number
  /** message size in bytes */
  size: number
  /** MAIL + RCPT + DATA in one write */
  pipe: boolean
  /** seconds */
  duration: number
  /** generator processes */
  procs: number
  starttls: boolean
  smtps: boolean
}

type Phase = 'banner' | 'ehlo' | 'starttls' | 'mail' | 'rcpt' | 'data' | 'pipe' | 'dot' | 'quit'

/** one SMTP session: EHLO, `msgs` transactions, QUIT. Latency of a transaction is MAIL sent to 250 after the dot. */
export function runSession(opt: LoadOptions, msg: Buffer, stats: RawStats, deadline: number): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now()
    let sock: net.Socket = net.connect({ host: opt.host, port: opt.port })
    sock.setNoDelay(true)
    let buf = ''
    let sent = 0
    let txStart = 0
    let phase: Phase = 'banner'
    let pending = 0
    let ended = false

    const finish = (err: boolean) => {
      if (ended) return
      ended = true
      if (err) stats.errors++
      sock.destroy()
      resolve()
    }
    const write = (s: string | Buffer) => sock.write(s)
    const quit = () => {
      phase = 'quit'
      write('QUIT\r\n')
    }
    const bad = (line: string) => {
      count(stats.badReply, line.slice(0, 60))
      quit()
    }
    const startTx = () => {
      if (sent >= opt.msgs || performance.now() > deadline) return quit()
      txStart = performance.now()
      if (opt.pipe) {
        phase = 'pipe'
        pending = 3
        write('MAIL FROM:<sender@example.net>\r\nRCPT TO:<user@example.com>\r\nDATA\r\n')
      } else {
        phase = 'mail'
        write('MAIL FROM:<sender@example.net>\r\n')
      }
    }
    const handle = (code: string, line: string): void => {
      switch (phase) {
        case 'banner':
          if (code !== '220') return bad(line)
          stats.bannerLat.push(performance.now() - t0)
          phase = 'ehlo'
          write('EHLO loadgen.example.net\r\n')
          return
        case 'ehlo':
          if (code !== '250') return bad(line)
          if (opt.starttls && !(sock as tls.TLSSocket).encrypted) {
            phase = 'starttls'
            write('STARTTLS\r\n')
            return
          }
          stats.connLat.push(performance.now() - t0)
          return startTx()
        case 'starttls': {
          if (code !== '220') return bad(line)
          sock.removeListener('data', onData)
          const upgraded = tls.connect({ socket: sock, rejectUnauthorized: false, servername: 'bench.local' })
          sock = upgraded
          attach(upgraded)
          upgraded.once('secureConnect', () => {
            stats.tlsLat.push(performance.now() - t0)
            phase = 'ehlo'
            write('EHLO loadgen.example.net\r\n')
          })
          return
        }
        case 'mail':
          if (code !== '250') return bad(line)
          phase = 'rcpt'
          write('RCPT TO:<user@example.com>\r\n')
          return
        case 'rcpt':
          if (code !== '250') return bad(line)
          phase = 'data'
          write('DATA\r\n')
          return
        case 'pipe':
          pending--
          if (pending > 0) return code === '250' ? undefined : bad(line)
          return handleData(code, line)
        case 'data':
          return handleData(code, line)
        case 'dot':
          if (code !== '250') return bad(line)
          sent++
          stats.msgs++
          stats.bytes += msg.length
          stats.txLat.push(performance.now() - txStart)
          return startTx()
        case 'quit':
          stats.sessions++
          stats.sessLat.push(performance.now() - t0)
          ended = true
          sock.end()
          resolve()
      }
    }
    const handleData = (code: string, line: string) => {
      if (code !== '354') return bad(line)
      phase = 'dot'
      write(msg)
      write('.\r\n')
    }
    function onData(d: Buffer) {
      buf += d.toString('latin1')
      let idx
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 1)
        if (line[3] === '-') continue
        handle(line.slice(0, 3), line)
      }
    }
    function attach(s: net.Socket) {
      s.on('data', onData)
      s.on('error', (e: NodeJS.ErrnoException) => {
        count(stats.errText, e.code ?? e.message)
        finish(true)
      })
      s.on('close', () => finish(phase !== 'quit'))
    }
    if (opt.smtps) sock = tls.connect({ socket: sock, rejectUnauthorized: false })
    attach(sock)
  })
}
