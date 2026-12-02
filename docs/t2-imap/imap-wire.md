# IMAP wire layer: framer, parser, encoder (08 §4.1–4.3, WP1–WP3)

Code: `packages/protocols/imap/src/framer.ts`, `src/parser/`, `src/encoder/`. Oracles: `conformance/imap/`, `tools/imap-corpus/`.
Sources read: RFC 9051, 3501 and the extension RFCs in `tools/imap-corpus/harvest.ts` (`IMAP_RFCS`), from
rfc-editor.org; imap-handler/imapkit (MIT) only as a test oracle. No GPL/AGPL/LGPL source was read; Dovecot ran only
as the `dovecot/dovecot` container.

## Framer

- Events per 08 §4.1. A literal marker counts only at the end of a line piece and outside a quoted string.
- **Stop points.** The framer stops after every `command-end`, `error`, `auth-line` and `idle-done` and holds the
  following bytes. `push(new Uint8Array(0))` resumes, and returns no events only when nothing more can be read. So the
  session can switch to IDLE or AUTHENTICATE mode, or drop the framer after STARTTLS (the held plaintext goes with it,
  RFC 9051 §6.2.1), before another byte is read. `literal-announced` waits for `acceptLiteral`/`rejectLiteral`.
- **Refusals.** A refused sync literal was never sent, so its command is over. A refused non-sync literal is swallowed
  together with the rest of its command.
- **Limits** (`FramerLimits`, 08 §7): line length, literal size, LITERAL- non-sync cap, literals per command, command
  size, and marker digits (`bad-literal`). An overlong line is skipped to its LF; its tag is read from the first 1 KiB
  so it does not depend on the split.
- `buffered` was added for `Engine.buffered` (docs/wp0/changes.md).

## Parser

- Recursive descent over a `Reader` (lines plus literals). One registry entry per extension (`grammarModules`):
  commands, FETCH items, SEARCH keys and STATUS items count only when their capability is active
  (`createParser({ capabilities })`). The RFC 9051 base (NAMESPACE … STATUS=SIZE) is always on.
- **Tiers.** Must and Should are complete. Later: CATENATE, UIDONLY (`BAD [UIDREQUIRED]`), UIDBATCHES, MESSAGELIMIT
  codes. Not yet: NOTIFY, MULTISEARCH, URLAUTH (RESETKEY/GENURLAUTH/URLFETCH), XAPPLEPUSHSERVICE, UIDAFTER/UIDBEFORE. Their
  verbs reach the session as `X-UNKNOWN` (decisions-needed #36).
- **State.** A command outside its RFC 9051 state is a BAD (`… not allowed in <state> state`).
- **Values.** INBOX is case-folded. Mailbox names are strict modified UTF-7: decoding must re-encode to the same octets
  and must contain no control character. Under `utf8Accept` (IMAP4rev2 or UTF8=ACCEPT enabled) they are UTF-8.
  Dates become `YYYY-MM-DD` and are checked against the calendar. date-time becomes ISO 8601 with the sender's offset.
  System flags take their RFC spelling. STORE/APPEND refuse other `\` flags, `\Recent` included (as Dovecot does).
  MODSEQ is `bigint` up to 2^63−1. SEARCH strings are decoded in their CHARSET; an unknown charset keeps the octets, so
  the session can answer `NO [BADCHARSET]`.
- **Bounds** (`ParserLimits`): nesting (lists, NOT, OR), sequence ranges, SEARCH keys. Any exception other than the
  parser's own becomes `Internal error: …`, so `parse` never throws; the fuzz oracle fails on that reason.

### Quirks table (lenient input)

| Client / source | Deviation | Test |
| --- | --- | --- |
| Manual sessions and scripts (telnet, nc); Dovecot accepts it too | bare LF ends a line | framer.test.ts "a bare LF ends a line" |
| Implementations written from RFC 5464's own examples | GETMETADATA options after the mailbox | parser-grammar.test.ts METADATA |
| Same | several GETMETADATA entries without parentheses | parser-grammar.test.ts METADATA |
| Any client; Dovecot accepts it | a LIST pattern that is not modified UTF-7 is kept as octets and matches nothing | parser-grammar.test.ts LIST |

## Encoder

- Typed `Response` → chunks; a stream (BODY[]/BINARY[] from the blob store, URLFETCH data) is its own chunk after its
  `{size}` header. The encoder chooses atom, quoted, literal or literal8. A quoted string is used if it has no CR, LF
  or NUL, is at most `maxQuoted` long, and has 8-bit only when it is valid UTF-8 and UTF-8 is on. Otherwise a literal
  is used. literal8 is used for BINARY[] with NUL, for streamed BINARY[], and for METADATA values with NUL. An astring
  is never the bare atom `NIL`.
- Mailbox names go out in modified UTF-7, or UTF-8 when the session has UTF-8 on. resp-text is one line, with
  non-ASCII as `?` until UTF-8 is on (RFC 9051 `text`).
- INTERNALDATE/SAVEDATE are written in UTC (`+0000`): the type holds an instant, not the sender's zone.
- BODYSTRUCTURE always carries the extension fields up to `body-fld-loc`.

## Oracles and results

| Oracle | Where | Result |
| --- | --- | --- |
| RFC example corpus: 2424 `C:`/`S:` examples from 45 RFCs (harvester: `node tools/imap-corpus/harvest.ts`) | `conformance/imap/corpus/`, `packages/protocols/imap/test/rfc-corpus.test.ts` | 626 of 669 client examples parse to their golden AST. 1693 of 1755 server examples survive parse → encode unchanged up to canonical form. The other 105 are each documented by category in `expected.json`, which must still fail |
| Chunk-split invariance | `packages/protocols/imap/test/framer.test.ts` (every split point, random chunks); `conformance/imap/fuzz.ts` (framer events and parse results for every input) | clean |
| ABNF generator: RFC 9051 §9 and the rules of 19 extension RFCs (`EXTENSION_RFCS`) parsed as ABNF (`tools/imap-corpus/abnf.ts`). Overrides cover prose rules, values that must agree and unregistered extension options; glue rules hook SORT, THREAD, QUOTA and ID into `command` (`conformance/imap/generate.ts`) | `conformance/imap/fuzz.ts` | 100% of generated commands accepted. Mutated ones are always answered: no throw, and parse time and AST size stay bounded. RFC 9051 derives `1,$`; we follow RFC 5182, which combines `$` with other numbers only through OR. ABNF-valid but unknown `\flag`s in STORE/APPEND are refused, as Dovecot does. 1 h run: see STATUS.md |
| Acceptance diff vs imap-handler (imapkit's parser) | fuzz report `imapkit` | valid commands: 0 differences. Mutated: every "we accept, imapkit refuses" case is `X-UNKNOWN` (unknown verbs go to plugins by design). Every "we refuse, imapkit accepts" case is arity or semantics, which imap-handler does not check (it parses syntax only) |
| Acceptance diff vs Dovecot 2.4.5 (black box: BAD or not) | `conformance/imap/dovecot-accept.ts` | see "Dovecot differences" below |
| Encoder round trip: parse(encode(x)) = x and encode(parse(y)) = y over generated typed responses of every type | `packages/protocols/imap/test/encoder-roundtrip.test.ts` (fast-check, fixed seed) with the oracle response parser `conformance/imap/responses.ts` | holds |

Canonical form for the server corpus (`conformance/imap/canonical.ts`): atom, quoted and literal forms of one string are
equal; keyword case is ignored; trailing NILs are dropped (BODYSTRUCTURE extension data may be omitted); date-times
compare as instants; ESEARCH ADDTO/REMOVEFROM pairs may be split over repeated items. Status text is compared exactly.

### Dovecot differences (BAD vs not BAD), by class

Run: seed 7, 20000 inputs (half generated, half mutated); 9258 sent, 8758 same answer, 416 different, 10742 skipped (state-changing verbs, several frames, unreadable tag), 84 timeouts (mutations that leave Dovecot waiting for literal bytes; the runner reconnects).
No class has us accepting what Dovecot refuses, apart from the session-level messageset check (A).

| Class | Count | Why it is expected |
| --- | --- | --- |
| Dovecot refuses sequence numbers above the message count while parsing (`Invalid messageset`) | 220 | the session does this check against its view (RFC 9051 `seq-number`: "The server should respond with a tagged BAD"); the parser is syntax-only |
| Both refuse; Dovecot answers NO, we BAD: names that are not modified UTF-7 / not UTF-8, and APPEND/COPY where Dovecot checks the mailbox before the rest of the arguments | 96 | RFC 9051: BAD = "command unknown or arguments invalid"; the session may map name errors to NO later |
| Dovecot ends a command at a bare CR and ignores the rest of the line | 55 | RFC 9051 requires CRLF; a bare CR inside a line is not TEXT-CHAR. We BAD |
| Dovecot accepts input the ABNF does not: extra arguments (NAMESPACE $, SUBSCRIBE x y), `\` in an atom, `ID` without arguments, STORE without flags, a literal inside a LIST pattern list | 32 | we follow the ABNF; no client is known to need these, so no quirk |
| Dovecot accepts 8-bit octets that are not UTF-8 in a quoted string (LIST pattern, SEARCH CHARSET) | 13 | RFC 9051 QUOTED-CHAR allows only UTF8-2..4 above 0x7F (rev1 allows none); we BAD |


Re-run (Dovecot 2.4.5 container on 127.0.0.1:33143):

```sh
node conformance/imap/dovecot-accept.ts --start-dovecot --count 20000 --seed 7
```
