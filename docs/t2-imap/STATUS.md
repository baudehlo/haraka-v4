# t2-imap STATUS

Branch `t2-imap`. Packages: `packages/imap` (framer, parser, encoder), `packages/message-index`. Oracles:
`conformance/imap/`, `conformance/imap/index-diff/`, `tools/imap-corpus/`.
Details: [imap-wire.md](imap-wire.md) (wire layer, quirks table, oracle results),
[message-index.md](message-index.md), [index-diff.md](index-diff.md), [requests.md](requests.md).

## Exit check (08 §10 M1 plus the index diff)

| Check | Result |
| --- | --- |
| RFC corpus 100% | 2424 examples from 45 RFCs. 626 of 669 client examples parse to their golden AST. 1693 of 1755 server examples round-trip parse → encode up to canonical form. The other 105 are documented by category in `conformance/imap/corpus/expected.json` (RFC placeholders `[...]`, SASL/DONE lines, RFC ABNF errata, Later-tier syntax, type gaps). The test fails if a documented entry starts passing |
| Chunk-split and ABNF fuzz clean for 1 h | FUZZ_RESULT |
| Round trip | parse(encode(x)) = x and encode(parse(y)) = y over generated responses of every `Response` type (fast-check, 3000 cases per run, fixed seed in CI) |
| 100% coverage | framer, parser, encoder and message-index: 100% lines, branches and functions (`npm run ci`) |
| Index diff | 0 unexplained differences vs Dovecot 2.4.5 (ENVELOPE, BODYSTRUCTURE, BODY[section] bytes) over 480, 1505 and 3005 messages (imaptest mboxes, edge cases, generated nasty MIME). 3 documented classes: [index-diff.md](index-diff.md) |
| Acceptance diff | imap-handler (imapkit's parser): 0 differences on valid commands. On mutated commands every difference is explained: `X-UNKNOWN` by design, or arity and semantics, which imap-handler does not check. Dovecot (BAD or not): 5 documented classes, none where we accept what Dovecot refuses apart from the session-level messageset check ([imap-wire.md](imap-wire.md)) |

## Done

- **Framer** (WP1): literals `{n}` `{n+}` `~{n}`, accept/reject by the session, LITERAL- cap, streaming chunks above
  the threshold, idle and authenticate modes, every 08 §7 framer limit. It stops after each command so mode changes
  and STARTTLS are safe.
- **Parser** (WP2): recursive descent, one grammar module per extension. Must and Should tiers complete. Later tier:
  CATENATE, UIDONLY, UIDBATCHES. Strict modified UTF-7, UTF-8 under UTF8=ACCEPT/rev2. Bounded nesting, ranges and
  SEARCH keys. Never throws. Quirks table in imap-wire.md.
- **Encoder** (WP3): every `Response` type. It chooses atom, quoted, literal or literal8, encodes mailbox names per
  session, and streams body sections as their own chunks.
- **Message index** (WP4, built by the sub-agent t2-message-index): streaming MIME tree with byte ranges, ENVELOPE,
  BODYSTRUCTURE, JMAP bodyStructure and part lists, SORT/THREAD keys (i;unicode-casemap), preview, attachments,
  indexed text, broken MIME best-effort.
- **Oracles** (WP10 IMAP parts): RFC harvester and golden corpus; ABNF parser and generator over RFC 9051 plus 19
  extension RFCs; fuzz runner (chunk split, never throw/slow/over-allocate, imap-handler diff); Dovecot acceptance
  diff; response parser and canonical form for the encoder; index diff.

## Gaps

- Later tier not parsed yet: NOTIFY, MULTISEARCH (ESEARCH command), URLAUTH (RESETKEY, GENURLAUTH, URLFETCH),
  XAPPLEPUSHSERVICE, MESSAGELIMIT search keys (UIDAFTER/UIDBEFORE), UIDONLY's UIDFETCH response. Their verbs reach the
  session as `X-UNKNOWN`.
- `ListResponseData` and `NamespaceDesc` carry no extension data (RFC 5258 tagged extensions, RFC 2342 namespace
  extensions). 5 corpus responses are documented as this type gap.
- The parser answers BAD where Dovecot answers NO for invalid mailbox names. `ParseError` has no NO form; the session
  can map these.
- The imapkit diff uses imapkit's parser (imap-handler), not imapkit's per-command checks inside its server.
- The ABNF generator covers RFC 9051 and the 19 extension RFCs in `EXTENSION_RFCS`. RFC 5256, 9208 and 2971 need
  hand-written glue rules (`GLUE` in generate.ts).
- Encoder writes INTERNALDATE in UTC: the `Response` type holds an instant, not the sender's zone.

## Interface changes

All in [docs/wp0/changes.md](../wp0/changes.md): `Framer.buffered`, `ParseError.code`, `FetchModifiers.partial`,
`StatusItem` `DELETED-STORAGE`, commands `CANCELUPDATE` and `GETJMAPACCESS`, string STATUS values (MAILBOXID),
`JMAPACCESS` response, `BADURL.url`, `MESSAGELIMIT` code, the framer's stop-point contract; message-index
`MimeParseProblem` `header-limit`.

## Re-run

```sh
npm run ci
node tools/imap-corpus/harvest.ts                       # refresh the RFC corpus (cache: conformance/work/rfc)
IMAP_CORPUS_UPDATE=1 node --test packages/imap/test/rfc-corpus.test.ts && npx biome format --write conformance/imap/corpus
node conformance/imap/fuzz.ts --seconds 3600 --seed 20261128 --report conformance/work/imap-fuzz-1h.json
node conformance/imap/dovecot-accept.ts --start-dovecot --count 20000 --seed 7   # Docker; container removed at the end
```

The index diff is re-run with the commands in [index-diff.md](index-diff.md).
