# w-nav STATUS

## Done

- **`/` opens the webmail** (`webmail/src/service.ts`, `HttpMount.exact` in `haraka/src/http.ts`; N43). The webmail
  adds a mount for `/` exactly: GET/HEAD get `302 Location: /webmail/` (query dropped), other methods 405. Longer
  prefixes still win and every other unmatched path stays 404; without the webmail `/` stays 404. Tested through
  `createServer` (`webmail/test/service.test.ts`): the MTA-STS policy on `mta-sts.<domain>`, `/mobileconfig`, the
  admin API and ACME's path are unchanged. Failed before the fix (404).
- **Links between the apps** (N43). Webmail account menu: "Admin panel" for `operator`/`tenant-admin` when the admin
  UI answers at `webmail.ini admin_url` (`/admin/`); roles from the admin API's `/me`. Admin header: "Back to
  webmail" when the webmail answers at `admin.ini webmail_url` (`/webmail/`). One `/auth` session cookie (`Path=/`)
  serves both apps, so each opens signed in. Tests: `webmail/test/admin-link.test.ts` (role check, probe),
  `admin-ui/test/units.test.ts` (probe), `webmail/e2e/suite/admin.suite.ts` (operator round trip, plain user sees
  no link), `admin-ui/e2e/nav.spec.ts` (link back, session carried; the admin e2e suite now composes the webmail).

## Notes for others

- "Back to webmail" shows for every admin UI user, also a principal without a mailbox.
- The listener test runs over plain HTTP; the TLS listener uses the same routing (`matchMount`).
