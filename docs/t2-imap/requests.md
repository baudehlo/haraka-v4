# Requests for the parent (root files)

## imap

- `package.json` scripts:
  ```jsonc
  "conformance:imap-fuzz": "node conformance/imap/fuzz.ts",
  "conformance:imap-accept": "node conformance/imap/dovecot-accept.ts",
  "imap:corpus": "node tools/imap-corpus/harvest.ts"
  ```
- `package.json` devDependencies: `"imap-handler": "1.4.0"` (MIT). `conformance/imap/fuzz.ts` imports it. Today it
  resolves only because `imapkit` (a devDependency of `packages/protocols/imap`) depends on it and npm hoists it.
- `CHANGELOG.md`:
  - `feat(imap): framer, parser and encoder`
  - `test(imap): RFC corpus, fuzz and Dovecot oracles`
  - `feat(message-index): MIME tree and message index`
- CI: a nightly job `npm run conformance:imap-fuzz -- --seconds 3600`. It needs the RFC texts: the first run fetches them
  from rfc-editor.org into `conformance/work/rfc`.
