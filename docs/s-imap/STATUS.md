# s-imap STATUS

Branch `s-imap`. Packages: `packages/imap` (engine, session, handler, service; the framer/parser/encoder from t2-imap),
`packages/pop3` (built by the sub-agent s-imap-pop3, [pop3.md](pop3.md)), COMPRESS=DEFLATE in `packages/wire`
([compress.md](compress.md)), `conformance/imap/` (server under test, LMTP, crash/model/diff wiring). Decisions:
[DECISIONS.md](DECISIONS.md). Requests for shared files: [requests.md](requests.md).

## Done

- **Engine** (`engine.ts`): framer → parser → encoder; one command at a time; literal decisions with `+`; streamed
  APPEND literals with acked chunks; STARTTLS/COMPRESS/LOGOUT holds; pre-auth timer; autologout.
- **Session** (`session/`): RFC 9051 state machine; the selected view (`Uint32Array` UIDs, pending expunges/arrivals/flag
  changes from the change log, held during FETCH/STORE/SEARCH/SORT/THREAD); EXISTS before FETCH; VANISHED under
  QRESYNC; rev1 `\Recent`; keyword FLAGS announcements; IDLE through the store notifier.
- **Commands**: CAPABILITY NOOP LOGOUT ID STARTTLS LOGIN AUTHENTICATE (SASL-IR; via `saslServiceRef`) ENABLE COMPRESS
  NAMESPACE SELECT EXAMINE (CONDSTORE, QRESYNC) CREATE (USE) DELETE RENAME SUBSCRIBE UNSUBSCRIBE LIST (LIST-EXTENDED,
  LIST-STATUS, SPECIAL-USE, MYRIGHTS, METADATA) LSUB STATUS (all items) APPEND (MULTIAPPEND, CATENATE, literal8)
  IDLE CLOSE UNSELECT EXPUNGE / UID EXPUNGE SEARCH (ESEARCH, SEARCHRES, PARTIAL, CONTEXT=SEARCH UPDATE, MODSEQ, WITHIN,
  SAVEDATE, OBJECTID) FETCH (every item, BINARY, PARTIAL, CHANGEDSINCE, VANISHED) STORE (UNCHANGEDSINCE) COPY MOVE
  SORT (SORT=DISPLAY, ESORT, CONTEXT=SORT) THREAD (ORDEREDSUBJECT, REFERENCES) GETQUOTA GETQUOTAROOT (limits from the
  directory) SETQUOTA (NO) ACL (GETACL SETACL DELETEACL LISTRIGHTS MYRIGHTS) GETMETADATA SETMETADATA REPLACE
  GETJMAPACCESS UIDBATCHES CANCELUPDATE.
- **08 §7 limits**: line, literal, literals per command, nesting, ranges, SEARCH keys (framer/parser); APPENDLIMIT;
  sessions per IP and per account; three auth failures per connection; LOGINDISABLED before TLS.
- **Service**: `createImapService` (`service` export for `config/services`): `imap` 143 STARTTLS and `imaps` 993
  implicit, `imap.ini` with reload for new sessions; store via `storeServiceRef`, SASL via `saslServiceRef`, quota via
  `directoryServiceRef`. POP3: `createPop3Service` likewise (110/995).
- **Log IDs**: every line through the connection logger (`conn_id`), commands rebound to `cmd_id = <session>.<n>`;
  test in session-edges.test.ts.

## Numbers

| Check | Result |
| --- | --- |
| imaptest compliance (dovecot/imaptest container, sqlite store) | 74 groups; base protocol 0/460 failed; extensions 8/342 failed, all in `uidbatches` (imaptest disagrees with RFC 10022; Dovecot does not implement it, I16). 4 groups skipped (NOTIFY, URLAUTH ×3: Later tier, not parsed). Dovecot 2.4: 0 failed, 6 skipped |
| imaptest stress | see [conformance.md](conformance.md) (s-imap-conf); the one error class found (FETCH NO on expunged messages) is fixed |
| Dovecot differential replay, crash 300 × kill -9, model tests | [conformance.md](conformance.md) |
| Performance, 100k mailbox | [perf.md](perf.md); store work in progress ([store-perf.md](store-perf.md)) |
| Coverage | `npm run ci` coverage gate (packages/imap ≥ 95/95/95; framer/parser/encoder 100%) |

## Gaps

- M4 budgets on a 100k mailbox are missed in the store (SELECT, header SEARCH, FETCH 1:* blocking): s-imap-store is
  moving the index out of the hot rows and adding a search-text prefilter.
- NOTIFY, URLAUTH, MULTISEARCH, XAPPLEPUSHSERVICE: Later tier, not parsed yet.
- Hooks: `imap_connect`, `imap_auth`, `imap_command`, `imap_append`, `imap_capabilities`, `imap_disconnect` are typed
  but the session does not call the kernel yet.
- `\Recent`, session caps and the recent map are per process.
- The real-client matrix (08 §8) is not run.

## Re-run

```sh
npm run ci
node conformance/imap/server.ts --port 23143 --lmtp-port 23024 --store sqlite --data /tmp/s-imap-data   # server under test
docker run --rm -v $PWD/conformance/work/imaptest-src/src/tests:/tests:ro dovecot/imaptest:latest \
  host=host.docker.internal port=23143 user=imaptest pass=pass test=/tests
```
