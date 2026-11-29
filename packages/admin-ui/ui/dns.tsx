import type { JSX } from 'preact'
import { type DnsRecord, type DoctorReport, recordLabel, zoneFile } from '../src/onboard.ts'
import { formatTime } from '../src/format.ts'
import { reportCounts } from '../src/wizard.ts'
import { Badge, CopyButton, Table } from './widgets.tsx'

export function RecordsTable({ records }: { records: readonly DnsRecord[] }): JSX.Element {
  return (
    <>
      <p>
        <CopyButton text={zoneFile(records)} label="all records as a zone file" />{' '}
        <span class="muted">Copy all records in zone-file form, or each value below.</span>
      </p>
      <Table label="DNS records to publish">
        <thead>
          <tr>
            <th scope="col">Record</th>
            <th scope="col">Type</th>
            <th scope="col">Name</th>
            <th scope="col">Value</th>
            <th scope="col">TTL</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} data-record={r.id}>
              <th scope="row">
                {recordLabel(r.id)} {r.required ? null : <Badge kind="muted">optional</Badge>}
                <div class="muted small-text">{r.purpose}</div>
              </th>
              <td>{r.type}</td>
              <td class="mono">
                {r.name} <CopyButton text={r.name} label={`${recordLabel(r.id)} name`} />
              </td>
              <td class="mono value">
                <span class="break">{r.value}</span> <CopyButton text={r.value} label={`${recordLabel(r.id)} value`} />
              </td>
              <td class="num">{r.ttl}</td>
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
        {Object.entries(counts)
          .map(([k, v]) => `${v} ${(STATUS[k] ?? k).toLowerCase()}`)
          .join(', ')}{' '}
        <span class="muted">checked {formatTime(report.checkedAt)}</span>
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
                {recordLabel(c.id)} {c.required ? null : <Badge kind="muted">optional</Badge>}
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
