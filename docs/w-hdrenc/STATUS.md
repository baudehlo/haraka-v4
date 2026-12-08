# w-hdrenc STATUS

v3 parity for header values a v3 plugin adds (Matt's decision).

## Done

- `transaction.add_header`/`add_leading_header` (`LegacyHeader.add`/`add_end` in
  `packages/kernel/haraka/src/legacy/compat.ts`) Q-encode a non-ASCII value with `libmime.encodeWords(value, 'Q')`
  after trimming trailing line breaks and before folding, as v3's haraka-email-message `Header.add` did. `libmime`
  5.6.5 (MIT, already installed through `@haraka/email-message`) is a direct dependency of `haraka`, so the output
  matches v3 byte for byte; the existing v4 encoders write B-encoded words.
- Tests compare `get_all`, `get_decoded` and the written header block with the real v3 `Header` for Latin-1, CJK,
  emoji, mixed ASCII and non-ASCII words, a long value, folds, and through a v3 plugin hook.

## Not changed (v3 differences found)

- A fold inside the non-ASCII run is encoded as `=0D=0A`; v3 `get_decoded` drops the CR LF, v4 (`@haraka/message-index`
  `decodeWords`) makes each a space.
- v3 `get()` of an added header has CRLF folds and no trailing `\n`; v4 gives every field the parsed shape (`\n` folds,
  trailing `\n`).
- `libmime.encodeWords` without a maximum length writes one encoded word however long the value, as v3 did, so a long
  value can exceed 78 (or 998) characters on one line.
