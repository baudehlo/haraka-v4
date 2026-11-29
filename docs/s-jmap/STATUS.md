# s-jmap status

Package `packages/jmap` (`@haraka/jmap`): the JMAP server as a `ServiceFactory` (`jmapService`, `jmapServiceFactory`)
with HTTP mounts `/.well-known/jmap`, `/jmap/session`, `/jmap/api`, `/jmap/upload`, `/jmap/download`,
`/jmap/eventsource`, `/jmap/ws`. Decisions: [DECISIONS.md](DECISIONS.md). Requests to other owners:
[requests.md](requests.md).

## Done

- RFC 8620 core: session object, method dispatch, result references (JSON pointer with `*`), creation ids across
  calls, implicit calls (`onSuccessUpdateEmail`/`onSuccessDestroyEmail`, `onSuccessDestroyOriginal`), method and set
  errors, request-level problem details (RFC 7807), every core limit (calls, request size, concurrent requests and
  uploads, objects in get/set), CORS, `Core/echo`.
- RFC 8621 mail: Mailbox get/changes/query/queryChanges(=cannotCalculate)/set; Email get (every property, every
  `header:` form, body values with charsets and truncation), query (every filter and sort, collapseThreads, anchors),
  queryChanges, changes, set (create from parts or bodyStructure, keyword and mailbox patches, destroy), import, parse,
  copy; Thread get/changes; SearchSnippet/get; Identity get/changes/set; EmailSubmission get/changes/query/set (to the
  queue through `queueStoreRef`, Bcc stripped); VacationResponse get/set/changes.
- RFC 8887 WebSocket (requests, push enable/disable, pushState), RFC 8620 §7 EventSource (types, closeafter, ping),
  PushSubscription with RFC 8030 Web Push, RFC 8291 encryption and RFC 8292 VAPID on node:crypto (RFC 9749
  capability when a key is configured).
- RFC 9404 Blob/upload, Blob/get, Blob/lookup; upload and download endpoints with per-account access checks.
- RFC 9425 Quota get/changes/query.
- RFC 9661 JMAP Sieve (SieveScript get/set/query/validate) from `@haraka/sieve`, for the webmail's Filters page.
- RFC 9007 MDN/send and MDN/parse (read receipts).
- RFC 9610 Contacts: AddressBook get/changes/set (default book, onSuccessSetIsDefault, onDestroyRemoveContents), ContactCard get/changes/query (every filter, RFC 9610 §3.3.1 phrase/token matching)/queryChanges/set; JSContact Card checks (RFC 9553).
- Store (now owned by s-jmap): tombstones carry EMAILIDs, `updateMailbox`, `setMetadata` MODSEQ, threading N5 plus `ThreadAssigner`.
- Auth seam: Bearer token map, directory Basic/Bearer; s-auth's request verifier plugs in as an authenticator.
- Store threading (decision N5) in `packages/store/src/service.ts` (`threadIdFor`).

## Numbers (2026-11-29)

- 233 tests in `packages/jmap/test` (HTTP end to end on the in-memory store, plus unit tests), about 3 s.
- Coverage of `packages/jmap/src`: 99.6% lines, 96.9% branches, 97.2% functions.
- Interop: jmap-client-ts 1.0.0 (MIT, dev dependency) runs session, Mailbox, Email query/get/set/changes against the
  server (`test/client.test.ts`).
- Suite smoke run (examples/suite copied to /tmp with ports 25025/25080 and `@haraka/jmap` in config/services): the
  session and Email/query answer over the shared HTTP listener with the dev directory's Basic auth. The SMTP side
  answered `451 Queuing declined or disabled` at end of DATA, so no mail reached the store in that run (s-server's
  suite config; reported).

## Gaps

- Delayed send / Undo Send waits on a queue `holdUntil` (requests.md R7).
- The JMAP-TestSuite re-run after the fixes is pending (held back while the machine is overloaded):
  `node conformance/jmap/run.ts`, then refresh `conformance/jmap/expected-failures.json`.

- WebSocket needs the shared listener's `upgrade` event (requests.md R1); `serveJmap` handles it standalone.
- After a restart, Thread/changes gives `cannotCalculateChanges` when an email removed before the restart had a thread
  this process never saw (J4).
- Contacts sharing (RFC 9670) is not done.
- Web Push subscriptions re-arm when their account is next used after a restart (J20).
- JMAP-TestSuite (Fastmail, black box, `conformance/jmap/`): 140/173 files passed on the first run; the 12 files with
  our bugs were fixed after it (see conformance/jmap/README.md); a re-run is pending.

## Re-run

```sh
node --test packages/jmap/test/*.test.ts packages/jmap/test/push/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/jmap/src/**' packages/jmap/test/*.test.ts packages/jmap/test/push/*.test.ts
```
