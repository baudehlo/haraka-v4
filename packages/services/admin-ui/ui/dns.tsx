import type { JSX } from 'preact'
import { formatTime } from '../src/format.ts'
import { type DnsRecord, type DoctorReport, recordLabel, zoneFile } from '../src/onboard.ts'
import { reportCounts } from '../src/wizard.ts'
import { Badge, CopyButton, Table } from './widgets.tsx'

export function RecordsTable({ records }: { records: readonly DnsRecord[] }): JSX.Element {
  return (
    <>
      <div class="records-bar">
        <CopyButton text={zoneFile(records)} label="all records as a zone file" />
        <span class="muted">Copy all records in zone-file form, or each value below.</span>
      </div>
      <Table label="DNS records to publish">
        <thead>
          <tr>
            <th scope="col">Record</th>
            <th scope="col">Type</th>
            <th scope="col">Name</th>
            <th scope="col">Value</th>
            <th scope="col" class="num">
              TTL
            </th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} data-record={r.id}>
              <th scope="row">
                <div class="record-title">
                  <span>{recordLabel(r.id)}</span>
                  {r.required ? null : <Badge kind="muted">optional</Badge>}
                </div>
                <div class="muted small-text">{r.purpose}</div>
              </th>
              <td>
                <span class="badge badge-muted mono">{r.type}</span>
              </td>
              <td class="mono">
                <span class="copy-cell">
                  <span class="break">{r.name}</span>
                  <CopyButton text={r.name} label={`${recordLabel(r.id)} name`} />
                </span>
              </td>
              <td class="mono value">
                <span class="copy-cell">
                  <span class="break">{r.value}</span>
                  <CopyButton text={r.value} label={`${recordLabel(r.id)} value`} />
                </span>
              </td>
              <td class="num mono">{r.ttl}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  )
}

const STATUS: Readonly<Record<string, string>> = {
  ok: 'OK',
  missing: 'Missing',
  wrong: 'Wrong',
  warn: 'Warning',
  error: 'Lookup failed',
}

export function DoctorTable({ report }: { report: DoctorReport }): JSX.Element {
  const counts = reportCounts(report)
  return (
    <>
      <p role="status" class="doctor-summary">
        <Badge kind={report.ok ? 'ok' : 'error'}>
          {report.ok ? 'All required records are right' : 'Needs attention'}
        </Badge>{' '}
        <span class="tnum">
          {Object.entries(counts)
            .map(([k, v]) => `${v} ${(STATUS[k] ?? k).toLowerCase()}`)
            .join(', ')}
        </span>{' '}
        <span class="muted tnum">checked {formatTime(report.checkedAt)}</span>
      </p>
      <Table label="DNS check">
        <thead>
          <tr>
            <th scope="col">Check</th>
            <th scope="col">Status</th>
            <th scope="col">Found</th>
            <th scope="col">What to do</th>
          </tr>
        </thead>
        <tbody>
          {report.checks.map((c) => (
            <tr key={c.id} data-check={c.id} data-status={c.status}>
              <th scope="row">
                <span class="record-title">
                  <span>{recordLabel(c.id)}</span>
                  {c.required ? null : <Badge kind="muted">optional</Badge>}
                </span>
              </th>
              <td>
                <Badge kind={c.status}>{STATUS[c.status] ?? c.status}</Badge>
              </td>
              <td class="mono break">{c.found.join(', ') || '—'}</td>
              <td class="break">{c.message}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  )
}
