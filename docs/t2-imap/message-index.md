# @haraka/message-index (WP4)

The message index and the shared MIME tree parser (08 §5). Contract: `packages/storage/message-index/src/{mime,imap-shapes,
index-schema}.ts` (WP0). Oracle: [index-diff.md](index-diff.md).

## Done

| Module | What |
| --- | --- |
| `parser.ts` | Streaming MIME parser: `push(chunk)`/`end()`, line based, never buffers bodies (header blocks up to `maxHeaderBytes`; lines over 64 KiB handled in pieces). Half-open header/body ranges into the stored bytes, IMAP section numbers, multipart, message/rfc822 and message/global nesting, digest defaults, limits → `problems`, broken MIME best-effort |
| `header.ts`, `bytes.ts` | Header fields (unfolded value, raw value), junk lines skipped; per-field UTF-8 with Latin-1 for other octets |
| `params.ts`, `charset.ts`, `encoded-word.ts` | RFC 2045 structured values, RFC 2231 continuations and charsets, RFC 2047 words, comments |
| `transfer.ts` | Streaming base64 / quoted-printable decoders with a `bad` flag |
| `address.ts`, `envelope.ts` | RFC 5322 address lists into ENVELOPE (Dovecot's reading of broken input), ENVELOPE (RFC 9051 §7.5.2) |
| `bodystructure.ts`, `part.ts` | BODYSTRUCTURE (`BODY` is the same without `ext`), `MimePart` |
| `section.ts` | `sectionRange(root, spec)`: `''`, `HEADER[.FIELDS[.NOT]]`, `TEXT`, `n.n`, `n.MIME`, `n.HEADER`, `n.TEXT` → byte range |
| `jmap.ts` | RFC 8621 §4.1.4 EmailBodyPart tree and the RFC's textBody/htmlBody/attachments algorithm |
| `collation.ts`, `subject.ts`, `date.ts`, `keys.ts` | `i;unicode-casemap` (RFC 5051), base subject (RFC 5256 §2.1), RFC 5322 dates, SortKeys (RFC 5256 §3, RFC 5957), ThreadKeys |
| `text.ts`, `builder.ts` | PREVIEW (RFC 8970), IndexedText, hasAttachment, charsets; `indexBuilder()` (`IndexBuilder`) |
| `indexer.ts` | `messageIndexer`: `builder(limits)` and the lazy `tree(read, size)` with `MimeTree.decoded()`/`raw()` |

Exports from `index.ts`: `messageIndexer`, `indexBuilder`, `TEXT_LIMITS`, `DEFAULT_LIMITS`, `sectionRange`,
`parseAddresses` and the address placeholders, `baseSubject`, `casemap`, `asciiCasemap`, `decodeWords`, `parseDate`,
`messageIds`.

## Choices

- **Dovecot compatibility first** for ENVELOPE, BODYSTRUCTURE and section bytes, except where an RFC says otherwise
  (message/global, non-UTF-8 header octets; see index-diff.md). The rules are black-box observations of Dovecot 2.4.
- **Section numbers.** The root is `''` (it is also part `1` when single-part). An encapsulated message's root shares
  its container's number when it is multipart, else it is `<n>.1`. `jmap` uses `section || '1'` as `partId`.
- **JMAP blobId** of a part is `<message blob>:<partId>`; the store resolves it through the index. `size` is the decoded
  size (every leaf is decoded once while streaming).
- **Defaults:** `DEFAULT_LIMITS` = depth 64, 5000 parts, 1 MiB header per part. `TEXT_LIMITS` = 256 KiB decoded text
  per part, 1 MiB per message for preview and `IndexedText.body`; `truncated` says when text was cut.
- **Text decoding:** declared charset via `TextDecoder` (unknown → UTF-8 with replacement); `us-ascii` that is valid
  UTF-8 is read as UTF-8, otherwise windows-1252. HTML is stripped for preview and search (head/script/style dropped).
- `hasAttachment`: an RFC 8621 attachment without `Content-Disposition: inline` (RFC 8621 §4.1.4 SHOULD).
- `damaged`: any part has a problem. `bad-encoding` is noted for any leaf whose base64/QP did not decode cleanly.

## Interface changes (recorded in docs/wp0/changes.md)

- `MimeParseProblem` gains `'header-limit'` (a header block over `maxHeaderBytes`; the rest of it is not parsed).

## Gaps

- `IndexedText.body` holds the parts in JMAP textBody/htmlBody; text inside attached messages is not indexed.
- Every leaf is base64/QP-decoded during indexing to get JMAP `size`; a 24.6 MiB message with an 18 MiB base64
  attachment indexes in ~270 ms (M-series laptop, Node 24). Counting alphabet characters would be cheaper if needed.
- `MimeBody` (core's lazy MTA body) is not implemented here; `messageIndexer.tree()` is what it would call.
- `casemap` uses JavaScript's uppercase where it maps to one character, plus the titlecase digraphs; it is not
  generated from UnicodeData.txt.
- No benchmark under `bench/` yet.

## Numbers

- 109 tests, 100% lines/branches/functions on `packages/storage/message-index/src/**`.
- `conformance/imap/index-diff/**`: 100% lines, 99.5% branches (only the `import.meta.main` line).
- Index diff: 0 unexplained differences over 480 + 1505 + 3005 messages (index-diff.md).

## Sources

RFCs 2045, 2046, 2047, 2183, 2231, 3282, 4790, 5051, 5256, 5322, 5957, 6532, 8621, 8970, 9051 (rfc-editor.org);
Dovecot 2.4 as a black-box container only; imaptest's mbox fixtures (MIT) as inputs. No other source was read.

## Re-run

```sh
node --test --experimental-test-coverage --test-coverage-include='packages/storage/message-index/src/**' 'packages/storage/message-index/test/*.test.ts'
node --test test/conformance/index-diff.test.ts
node conformance/imap/index-diff/run.ts --start-dovecot --tests conformance/work/imaptest-src/src/tests
```
