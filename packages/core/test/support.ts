import {
  createLogger,
  createNotes,
  createResultStore,
  type DecideSpec,
  type LifecycleSpec,
  type ListenerName,
  type LogRecord,
  type Logger,
  type ObserveSpec,
  type ProvideSpec,
  type ResolvedScope,
  resolveScope,
  type ServerContext,
  type ServerInfo,
  type Session,
  type SessionContext,
  type SessionId,
  type TraceId,
  type Transaction,
  type TransactionContext,
  type TransactionId,
  type TransformSpec,
  type Verdict,
} from '@haraka/core'

/** A hook map for kernel tests: one hook of each kind and context. */
export interface TestHooks {
  init_master: LifecycleSpec<ServerContext>
  connect: DecideSpec<SessionContext, [], Verdict>
  helo: DecideSpec<SessionContext, [host: string], Verdict>
  mail: DecideSpec<TransactionContext, [from: string], Verdict | 'discard'>
  rcpt: DecideSpec<TransactionContext, [a: string, b: string, c: string], Verdict>
  lookup: ProvideSpec<SessionContext, [], string | null, 'reject' | 'tempfail'>
  capabilities: TransformSpec<SessionContext, readonly string[], [], 'reject'>
  rset: LifecycleSpec<SessionContext>
  disconnect: ObserveSpec<SessionContext>
  deny: DecideSpec<SessionContext, [denied: unknown], 'accept'>
}

export function recordLogger(level: LogRecord['level'] = 'debug'): { log: Logger; records: LogRecord[] } {
  const records: LogRecord[] = []
  return {
    log: createLogger({ sinks: [{ format: 'json', write: (r) => records.push(r) }], level }, { scope: 'worker:0' }),
    records,
  }
}

let n = 0

export function makeSession(
  log: Logger,
  opts: { scope?: ResolvedScope; relaying?: boolean; tls?: boolean } = {},
): Session {
  const id = `S${++n}` as SessionId
  const session = {
    id,
    protocol: 'smtp',
    listener: { name: 'smtp' as ListenerName, protocol: 'smtp', host: '127.0.0.1', port: 25, implicitTls: false },
    remote: { ip: '192.0.2.1', port: 1234, host: null, isPrivate: false, isLocal: false },
    local: { ip: '127.0.0.1', port: 25, host: 'mx.test' },
    proxy: null,
    tls: opts.tls ? { version: 'TLSv1.3' } : null,
    hello: { verb: 'EHLO', host: 'client.test' },
    auth: null,
    relaying: opts.relaying ?? false,
    setRelaying() {},
    tenant: null,
    traceId: 'trace' as TraceId,
    notes: createNotes('session'),
    results: createResultStore(log),
    transaction: null,
    transactionCount: 0,
    capabilities: [],
    errors: 0,
    decisions: [],
    startedAt: 0,
    scope: opts.scope ?? resolveScope({ listener: 'smtp' }),
  }
  return session as unknown as Session
}

export function makeTxn(session: Session, log: Logger, opts: { relaying?: boolean } = {}): Transaction {
  return {
    id: `${session.id}.1` as TransactionId,
    session: session.id,
    mailFrom: { address: 'a@b.test', host: 'b.test' },
    mailParams: {},
    rcpts: [],
    headers: { add() {} },
    body: null,
    notes: createNotes('transaction'),
    results: createResultStore(log),
    relaying: opts.relaying ?? false,
    tenant: null,
    traceId: session.traceId,
    scope: session.scope,
    startedAt: 0,
  } as unknown as Transaction
}

export const server: ServerInfo = { name: 'test', notes: createNotes('server'), listeners: [], worker: 0 }
