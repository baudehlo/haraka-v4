# Status (m-webui)

Two items from main a345df8d, each with a failing test first; one commit each.

| Item | Fix | Decision |
|---|---|---|
| Webmail compose: the To field was 64 px wide (`.compose-fields .field > span` matched the address field too), Cc/Bcc sat right after it, and the suggestions popup, as wide as that field, wrapped names and spilled addresses | `ui/address-input.tsx` is a flex container that fills the row (Cc/Bcc ends the row); the popup is sized to its content, at most the field, with name and dimmed address on one line. `e2e/compose.spec.ts` checks the geometry at 1280 and 390 and attaches screenshots | `docs/u-webmail/DECISIONS.md` unchanged |
| `/mobileconfig` was unsigned, so iOS showed it "Not Verified" | Signed with the server's TLS certificate and key (CMS, RFC 5652): ACME's for `[main] host`, else tls.ini's, through `ServiceContext.certStore` (new); the chain travels inside the signature. Unsigned, with one log line, when nothing can sign. `openssl cms -verify` in the package, quickstart and e2e tests | d9-autocfg A6, s-admin A7 |

Shared files requested: [requests.md](requests.md). Screenshots of the compose row at 1280 and 390 (the `car` and the long
`max` suggestion): `shots/`.

Open: onboard's `certificates()` still reads tls.ini and the ACME store itself for DANE records; it could use `ctx.certStore`.
