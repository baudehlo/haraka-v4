# s-admin: onboard admin API (contract)

Mounted by `@haraka/onboard`'s service at `/api/v1/onboard` (an `auth: 'none'` HttpMount that checks every request
itself, like s-auth's `/api/v1/directory`). JSON in and out; errors are RFC 9457 problem details
(`{ type, title, status, detail? }`, `content-type: application/problem+json`), as s-auth's.

## Who may call

- A request verified by s-auth's `webAuthServiceRef.verifyRequest` (cookie + `X-CSRF-Token` on unsafe methods, or
  Bearer) whose principal has the `operator` role: every route.
- A `tenant-admin`: the `GET` routes for domains of its own tenant (directory `domain(name).tenant`); others 404.
- `Authorization: Bearer <http.ini [admin] token>` (else the install's `<root>/admin.token`): operator.
- Anything else: 401 (no credentials) or 403/404.

## Types

```ts
type RecordType = 'MX' | 'TXT' | 'CNAME' | 'SRV' | 'TLSA' | 'A' | 'AAAA'
interface DnsRecord {
  id: string            // stable: 'mx', 'spf', 'dkim:<selector>', 'dmarc', 'mta-sts', 'mta-sts-host', 'tls-rpt',
                        // 'autoconfig', 'autodiscover', 'srv:submissions', 'srv:imaps', 'srv:jmap', 'tlsa:<host>', ...
  type: RecordType
  name: string          // FQDN without the trailing dot, e.g. '_dmarc.example.com'
  value: string         // presentation form: MX '10 mail.example.com', SRV '0 1 465 mail.example.com', TXT unquoted
  ttl: number
  purpose: string       // one line for humans
  required: boolean     // false = recommended / optional
}
type CheckStatus = 'ok' | 'missing' | 'wrong' | 'warn' | 'error'
interface DoctorCheck {
  id: string            // the record id, or 'ptr', 'mta-sts-policy', 'fcrdns'
  status: CheckStatus
  expected?: DnsRecord
  found: string[]       // values seen in DNS (presentation form)
  message: string       // what is wrong and what to do; '' when ok
  required: boolean     // a failing required check fails the report (required records and reverse DNS)
}
interface DoctorReport { domain: string; checkedAt: string; ok: boolean; checks: DoctorCheck[] }  // ok = no required check failed
interface DkimKeyInfo {
  selector: string
  algorithm: 'rsa-sha256' | 'ed25519-sha256'
  bits?: number
  state: 'active' | 'pending' | 'retired'
  createdAt: string     // ISO
  record: DnsRecord     // the TXT record to publish at <selector>._domainkey.<domain>
}
interface Certificate { names: string[]; notAfter: string; issuer: string; source: 'acme' | 'file' }
interface AcmeOrder { id: string; names: string[]; status: 'pending' | 'ready' | 'valid' | 'invalid'; error?: string; createdAt: string }
```

## Routes

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | `/api/v1/onboard/domains/:domain/records` | | `{ domain, records: DnsRecord[] }` |
| GET | `/api/v1/onboard/domains/:domain/doctor` | | `DoctorReport` (live DNS lookups) |
| GET | `/api/v1/onboard/domains/:domain/dkim` | | `{ keys: DkimKeyInfo[] }` |
| POST | `/api/v1/onboard/domains/:domain/dkim` | `{ algorithm?: 'rsa-sha256' \| 'ed25519-sha256', bits?: 2048 }` | 201 `DkimKeyInfo`: active when the domain has no active key, else pending |
| POST | `/api/v1/onboard/domains/:domain/dkim/:selector/activate` | `{ force?: boolean }` | `{ keys }`; 409 `dkim-not-published` unless the TXT record resolves (or `force`) |
| DELETE | `/api/v1/onboard/domains/:domain/dkim/:selector` | | 204; 409 when the key is active |
| GET | `/api/v1/onboard/certificates` | | `{ certificates: Certificate[], orders: AcmeOrder[] }` |
| POST | `/api/v1/onboard/certificates` | `{ names: string[] }` | 202 `AcmeOrder` (ACME HTTP-01) |
| GET | `/api/v1/onboard/certificates/orders/:id` | | `AcmeOrder` |

The UI creates and lists domains through s-auth's `/api/v1/directory/domains`, then calls the routes above.
