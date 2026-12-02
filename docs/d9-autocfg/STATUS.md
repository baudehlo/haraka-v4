# d9-autocfg STATUS

Branch `d9-autocfg`. WP-D9 (research 09 §7): calendars and contacts discoverable and set up in one step. Owns
`packages/services/autoconfig`, `packages/services/onboard`, `packages/kernel/bundle`, `examples/suite` (autoconfig), `conformance/e2e/dav.test.ts`,
the guide's Calendars and contacts section and `docs/d9-autocfg/**`. Decisions: [DECISIONS.md](DECISIONS.md).

## Done

- Apple `.mobileconfig`: `com.apple.caldav.account` and `com.apple.carddav.account` beside `com.apple.mail.managed`
  in one profile (host, port, SSL, principal URL = the DAV context URL, username = the address). Keys from Apple's
  device-management schemas (MIT). Validated with `plist` in the tests and `plutil -lint` (macOS) by hand. No signing
  option exists on main, so profiles stay unsigned.
- Thunderbird `config-v1.1.xml`: `<addressBook type="carddav">` and `<calendar type="caldav">` per the documented
  format. Thunderbird's own discovery is RFC 6764, covered by the records and redirects below.
- `autoconfig.ini [dav]` (`enabled`, `url`): one source for the profile, the Thunderbird file and the DNS records.
- onboard records: `_caldavs._tcp`/`_carddavs._tcp` SRV + `TXT path=/dav/`, `.` records for cleartext. Doctor: the
  TXT path and the `/.well-known/caldav|carddav` redirects (new `fetchRedirect` seam).
- Quickstart: lists the CalDAV/CardDAV URL and the Apple profile link; writes the DAV URL for non-443 ports. The
  printed zone has the RFC 6764 records. The quickstart test checks the well-known redirect, the principal, the
  default calendar (`Calendar`) and address book (`Contacts`), and the three profile payloads over HTTPS.
- `examples/suite`: `autoconfig.ini [dav] url=http://127.0.0.1:21080/dav/`.
- e2e `conformance/e2e/dav.test.ts` (quickstart install, real server, tsdav): bare address → SRV + TXT → context path →
  default calendar and address book; SRV-less fallback → `https://<domain>/.well-known/caldav` → 301 → `/dav/` →
  calendars + an event PUT; a user added over the admin API gets their own collections and logs in with an `http`
  app password (wrong password → 401); the Apple profile parses as a plist with the three payload types, unique
  UUIDs and identifiers, and its principal URL leads tsdav to the address book; Thunderbird's file leads tsdav to the
  calendar.
- Guide: "Calendars and contacts" (Apple, Thunderbird, DAVx⁵, app passwords, DNS and the website redirect).

## Numbers

`npm run ci` green after merging main. Coverage (lines / branches / functions): autoconfig 100 / 97.7 / 100, onboard
99.5 / 97.0 / 98.8, bundle 100 / 97.6 / 100. `conformance/e2e/dav.test.ts`: 5 checks, about 1.3 s.

## Gaps

- No real client was run: no iOS/macOS profile install, Thunderbird or DAVx⁵ session recording (no devices here).
- Whether a Thunderbird release reads `<addressBook>`/`<calendar>` from config-v1.1.xml is not verified (DECISIONS A7).
- Webmail calendar links: the webmail calendar (D8) is not on main; quickstart prints the webmail URL only.
- Autodiscover (Outlook) has no calendar or contacts settings.
- The doctor checks the well-known redirects on the DAV host, not on the bare domain's website.

## Re-run

```sh
node --test packages/services/autoconfig/test/*.test.ts packages/services/onboard/test/records.test.ts packages/services/onboard/test/doctor.test.ts packages/services/onboard/test/service.test.ts packages/kernel/bundle/test/quickstart.test.ts
node --test --test-force-exit conformance/e2e/dav.test.ts
npm run ci
```
