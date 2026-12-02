# d9-autocfg decisions (WP-D9)

Calendars and contacts discoverable and set up in one step (research 09 §7, D9). The d0-dav decisions D1–D29 stand.
Each row: the decision, why, the main alternative, how to change it.

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| A1 | `autoconfig.ini [dav]` (`enabled` true, `url` empty = `https://<host>/dav/`) is the one source of the DAV URL for the Apple profile, the Thunderbird file and onboard's SRV/TXT records | autoconfig.ini already describes every client endpoint; onboard reads it for the other SRV records | derive it from `dav.ini` and `http.ini` | `autoconfigConfigShape`, `clientSettings` |
| A2 | `[dav] enabled` defaults to true and is not tied to `@haraka/dav` being in `config/services` | a service cannot see which other services are composed; quickstart and the suite both run DAV | detect the DAV service through a service ref | set `enabled=false` on installs without DAV |
| A3 | One Apple profile carries the mail, CalDAV and CardDAV payloads | the task: one step sets up all three; iOS asks for the password per account | one profile per protocol, or a `?with=` parameter | `mobileconfig()` |
| A4 | `CalDAVPrincipalURL`/`CardDAVPrincipalURL` are the context URL (`https://<host>/dav/`), not `/dav/principals/<account>/` | the endpoint is unauthenticated, so it must not reveal account ids; the device asks DAV:current-user-principal there (RFC 6764 §6, step 5); the e2e test follows that path with tsdav | look the account up in the directory and give the exact principal | `mobileconfig.ts` |
| A5 | Payload UUIDs are name-based (`<email>/mail`, `/caldav`, `/carddav`), the profile's from the address | a new download replaces the installed accounts instead of adding copies | random UUIDs | `nameUuid` callers |
| A6 | Profiles stay unsigned | main has no signing option to respect; signing needs a CMS (PKCS#7) signer and a key the device trusts | sign with the TLS certificate | a `[mobileconfig] sign` option with a CMS signer |
| A7 | Thunderbird: `<addressBook type="carddav">` and `<calendar type="caldav">` after `</emailProvider>`, `http-basic`, `serverURL` = the DAV URL | the documented config-v1.1 format (wiki.mozilla.org/Thunderbird:Autoconfiguration:ConfigFileFormat, fetched 2026-11-30). The same page says Thunderbird itself discovers CardDAV and CalDAV by RFC 6764, so the SRV/TXT records and the well-known redirects are what Thunderbird relies on. Whether a Thunderbird release reads these two elements was not verified here (no Thunderbird run) | omit them | `mozillaConfig` |
| A8 | Records: `_caldavs._tcp`/`_carddavs._tcp` SRV `0 1 <port> <host>` plus `TXT path=<path>` at the same names; over TLS also `_caldav._tcp`/`_carddav._tcp` SRV `0 0 0 .`; an http URL (development) publishes `_caldav`/`_carddav` instead. All optional | RFC 6764 §3–4; the `.` target (RFC 2782) says cleartext is not offered, as for IMAP and POP3 | omit the `.` records | `domainRecords` |
| A9 | The doctor checks the TXT `path=` value and that `/.well-known/caldav` and `/.well-known/carddav` on the DAV host redirect to the DAV URL: one request each, redirects not followed, verified HTTPS, not required | RFC 6764 §5 requires the redirect; the HTTP seam (`fetchRedirect`) keeps tests offline | also check `https://<domain>/.well-known/…` (often a website elsewhere) | `runDoctor`, `DoctorInputs.davUrl` |
| A10 | Default collections come from the groupware store's first `open` of an account (d0-dav D22); quickstart does not pre-create them | the server owns the store; a new account gets them the same way as the first one | open the store from quickstart for the admin | `GroupwareService.open` |
| A11 | Quickstart writes `autoconfig.ini [dav] url` only for a non-443 HTTPS port | `[main] host` stays the only place the host name is written | always write the URL | `autoconfigSections` |
| A12 | The e2e test plays the network: a `fetch` for tsdav that sends every host name to the listener, with TLS verified under the URL's host name. The SRV-less case adds the bare domain to the test certificate | tsdav does no DNS; the server only sees Host and SNI, as from a real resolver | real DNS and a hosts file | `conformance/e2e/dav.test.ts` |
| A13 | `plist` (MIT) parses profiles in the tests; `plutil -lint` (macOS) was run by hand | an independent parser checks the XML and the plist structure | a hand-written parser | `packages/services/autoconfig/package.json` devDependencies |

## Sources (clean-room)

RFC 6764, 2782, 4918, 5397; Apple device-management schemas (github.com/apple/device-management, MIT:
`com.apple.caldav.account.yaml`, `com.apple.carddav.account.yaml` and their examples); the Thunderbird config-v1.1
format page; tsdav (MIT) as a client. No server source was read.
