# @haraka/autoconfig

Mail client autoconfiguration on the shared HTTP listener: Mozilla autoconfig, Microsoft Autodiscover, Apple
`.mobileconfig` profiles and the MTA-STS policy file. The `autoconfig` service (`config/services` line
`@haraka/autoconfig`) runs in the server process; `@haraka/onboard` reads the same settings to build DNS records.

## What it does

- Mozilla autoconfig (`config-v1.1.xml`) at `/.well-known/autoconfig/mail/config-v1.1.xml` and
  `/mail/config-v1.1.xml`, by `emailaddress` or by the `autoconfig.` host name.
- Autodiscover: POX XML (`POST /autodiscover/autodiscover.xml`, Outlook schema, 64 KiB body limit) and the JSON
  redirect (`/autodiscover/autodiscover.json`); `/Autodiscover` and `/AutoDiscover` casings too.
- Apple configuration profiles (unsigned) at `/mobileconfig?email=…`.
- The MTA-STS policy at `/.well-known/mta-sts.txt` (on the `mta-sts.` host).
- Logins are the full email address; implicit TLS is announced first (submission 465 and IMAPS 993), STARTTLS 587
  beside it; JMAP's session URL is included.
- Answers only for the directory's local and alias domains (404 otherwise); with no directory, every domain.
- All routes are `auth: none`; the settings follow `autoconfig.ini` reloads.

## Public API

- Service: `service` (`autoconfigService()`), `autoconfigService({ domains? })`. Uses `directoryServiceRef` when
  present. HTTP mounts as above.
- `autoconfigMounts(settings, opts)`, `loadClientSettings(ctx)`, `clientSettings(cfg, me)`, `directoryDomains`,
  `domainOfHost`, `parseAddress`.
- Formats: `mozillaConfig`, `autodiscoverXml`, `autodiscoverError`, `parsePoxRequest`, `OUTLOOK_SCHEMA`,
  `mobileconfig`, `mtaStsPolicy`.
- `autoconfigConfigShape`, `AutoconfigConfig`, `ClientSettings`, `Endpoint`, `MtaStsSettings`.

## Configuration

`autoconfig.ini` (host names fall back to `[main] host`, then `config/me`):

| Section | Keys (defaults) |
| --- | --- |
| `[main]` | `host` (empty), `name` (empty = the mail domain) |
| `[imap]` | `enabled` (true), `host`, `port` (993), `tls` (`implicit`; `starttls`) |
| `[pop3]` | `enabled` (false), `host`, `port` (995), `tls` (`implicit`) |
| `[submission]` | `enabled` (true), `host`, `port` (465), `tls` (`implicit`) |
| `[submission_starttls]` | `enabled` (true), `port` (587) |
| `[jmap]` | `enabled` (true), `url` (empty = `https://<host>/.well-known/jmap`) |
| `[mta_sts]` | `mode` (`testing`; `none`, `enforce`), `max_age` (604800 s, 86400–31557600), `mx` (empty = the host) |

## Standards

Mozilla autoconfig `config-v1.1.xml`, Microsoft [MS-OXDSCLI] (POX Autodiscover), Apple Configuration Profile
Reference (`com.apple.mail.managed`), RFC 8461 (MTA-STS policy), RFC 8314 and 6409 (submission ports), RFC 8620 §2.2
(JMAP session URL).

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/config`, `@haraka/auth`, `haraka` (service types).
- Used by: `onboard` (client settings for DNS records), `bundle` (quickstart).

## Tests

```sh
node --test 'packages/autoconfig/test/**/*.test.ts'
```

`service.test.ts` runs over the real server and HTTP.

## Limits and gaps

- `.mobileconfig` profiles are unsigned.

Details: [docs/s-admin/STATUS.md](../../docs/s-admin/STATUS.md), [docs/s-admin/DECISIONS.md](../../docs/s-admin/DECISIONS.md).
