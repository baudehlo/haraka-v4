import { Fragment, type JSX } from 'preact'
import { formatRoute } from '../src/routes.ts'
import { formatTime, relativeTime } from '../src/format.ts'
import { parsePrometheus, summarize } from '../src/metrics.ts'
import { formatBytes } from '../src/validate.ts'
import { useApp, useLoad } from './hooks.ts'
import { Badge, Card, ErrorText, Loading, Page, Table } from './widgets.tsx'

const n = (v: number | null) => (v === null ? 'n/a' : String(v))

export function Dashboard(): JSX.Element {
  const { session, now } = useApp()
  const health = useLoad(() => session.server.readyz(), [])
  const metrics = useLoad(async () => parsePrometheus(await session.server.metrics()), [])
  const stats = useLoad(() => session.server.stats(), [])
  const refresh = () => {
    health.reload()
    metrics.reload()
    stats.reload()
  }
  const summary = metrics.data ? summarize(metrics.data) : null
  return (
    <Page
      title="Dashboard"
      actions={
        <button type="button" onClick={refresh}>
          Refresh
        </button>
      }
    >
      <div class="grid">
        <Card title="Health">
          <ErrorText error={health.error} />
          {health.data ? (
            <>
              <p>
                <Badge kind={health.data.ready ? 'ok' : 'error'}>{health.data.ready ? 'Ready' : 'Not ready'}</Badge>
              </p>
              <ul class="checks" aria-label="Health checks">
                {health.data.checks.map((c) => (
                  <li key={c.name}>
                    <Badge kind={c.ok ? 'ok' : 'error'}>{c.ok ? 'ok' : 'failing'}</Badge> <strong>{c.name}</strong>{' '}
                    <span class="muted">{c.detail ?? ''}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : health.loading ? (
            <Loading what="health" />
          ) : null}
        </Card>
        <Card title="Traffic">
          <ErrorText error={metrics.error} />
          {summary ? (
            <dl class="stats" aria-label="Traffic">
              <dt>Messages in</dt>
              <dd data-metric="messages-in">{n(summary.messagesIn)}</dd>
              <dt>SMTP sessions</dt>
              <dd data-metric="sessions">{n(summary.sessionsTotal)}</dd>
              <dt>Open connections</dt>
              <dd data-metric="connections">{n(summary.sessionsActive)}</dd>
              <dt>Rejected (5xx)</dt>
              <dd>{n(summary.rejected)}</dd>
              <dt>Temporary failures (4xx)</dt>
              <dd>{n(summary.tempfailed)}</dd>
              <dt>Plugin errors</dt>
              <dd>{n(summary.pluginErrors)}</dd>
              <dt>Messages out</dt>
              <dd class="muted">not exported yet</dd>
            </dl>
          ) : metrics.loading ? (
            <Loading what="metrics" />
          ) : null}
        </Card>
        <Card title="Queue">
          <ErrorText error={stats.error} />
          {stats.data ? (
            <dl class="stats" aria-label="Queue">
              <dt>Items</dt>
              <dd data-metric="queue-items">{stats.data.items}</dd>
              <dt>Size</dt>
              <dd>{formatBytes(stats.data.bytes)}</dd>
              <dt>Oldest</dt>
              <dd>
                {stats.data.oldest === null
                  ? '—'
                  : `${formatTime(stats.data.oldest)} (${relativeTime(stats.data.oldest, now())})`}
              </dd>
              {Object.entries(stats.data.byClass).map(([cls, count]) => (
                <Fragment key={cls}>
                  <dt>Class {cls}</dt>
                  <dd>{count}</dd>
                </Fragment>
              ))}
            </dl>
          ) : stats.loading ? (
            <Loading what="queue statistics" />
          ) : null}
          <p>
            <a href={formatRoute({ view: 'queue' })}>Open the queue</a>
          </p>
        </Card>
      </div>
      {metrics.data ? (
        <details class="card">
          <summary>All metrics</summary>
          <Table label="All metrics">
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Labels</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {metrics.data.flatMap((f) =>
                f.samples
                  .filter((s) => !s.name.endsWith('_bucket'))
                  .map((s) => (
                    <tr key={`${s.name}${JSON.stringify(s.labels)}`}>
                      <td title={f.help}>{s.name}</td>
                      <td>
                        {Object.entries(s.labels)
                          .map(([k, v]) => `${k}=${v}`)
                          .join(' ')}
                      </td>
                      <td class="num">{s.value}</td>
                    </tr>
                  )),
              )}
            </tbody>
          </Table>
        </details>
      ) : null}
    </Page>
  )
}
