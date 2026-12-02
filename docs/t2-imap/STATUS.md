# t2-imap STATUS

Branch `t2-imap`. Packages: `packages/protocols/imap` (framer, parser, encoder), `packages/storage/message-index`. Oracles:
`conformance/imap/`, `conformance/imap/index-diff/`, `tools/imap-corpus/`.
Details: [imap-wire.md](imap-wire.md) (wire layer, quirks table, oracle results),
[message-index.md](message-index.md), [index-diff.md](index-diff.md), [requests.md](requests.md).

## Exit check (08 §10 M1 plus the index diff)

| Check | Result |
| --- | --- |
| RFC corpus 100% | 2424 examples from 45 RFCs. 626 of 669 client examples parse to their golden AST. 1693 of 1755 server examples round-trip parse → encode up to canonical form. The other 105 are documented by category in `conformance/imap/corpus/expected.json` (RFC placeholders `[...]`, SASL/DONE lines, RFC ABNF errata, Later-tier syntax, type gaps). The test fails if a documented entry starts passing |
| Chunk-split and ABNF fuzz clean for 1 h | clean: seed 20261128, 104,191,146 inputs in 3600 s. Half were generated from RFC 9051 plus 19 extension grammars and half were mutated. 0 failures: every generated command was accepted, framer events and parse results were identical under random splits, nothing threw, max parse 47.6 ms (bound 100 ms), AST size stayed bounded. imap-handler differences: 0 on generated commands. On mutated ones, 12,195,728 are our X-UNKNOWN and 2,994,033 are inputs that imap-handler parses but that break arity or semantics. The rest (95) were NUL in a plain APPEND/REPLACE literal, which we accepted; that is now refused (RFC 9051 `literal` is *CHAR8). After that fix a 5-minute run (seed 20261129, 8.7 M inputs) was clean with 0 such differences |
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
- A streamed APPEND literal (above the stream threshold) is not checked for NUL by the parser; the session or blob
  writer must refuse NUL in a non-binary streamed literal.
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
IMAP_CORPUS_UPDATE=1 node --test packages/protocols/imap/test/rfc-corpus.test.ts && npx biome format --write conformance/imap/corpus
node conformance/imap/fuzz.ts --seconds 3600 --seed 20261128 --report conformance/work/imap-fuzz-1h.json
node conformance/imap/dovecot-accept.ts --start-dovecot --count 20000 --seed 7   # Docker; container removed at the end
```

The index diff is re-run with the commands in [index-diff.md](index-diff.md).
