# x-milter requests

## packages/core + packages/haraka (s-server): WP0 additions for milter modifications

1. `HeaderEditor.insert(index: number, name: string, value: string): void` — insert at a position (0 = top). Milters
   insert at a position (rspamd puts Authentication-Results at index 1, under the MTA's Received). Implementation for
   `packages/haraka/src/smtp/headers.ts`:

   ```ts
   insert(index: number, name: string, value: string): void {
     const field = { name, raw: ` ${value}` }
     const at = Math.max(0, Math.min(index, this.#fields.length))
     this.#fields.splice(at, 0, field)
     this.#onChange?.({ op: 'add', index: at, field })
   }
   ```

2. `MessageBody.replaceBody(bytes: Uint8Array): void` — replace the bytes after the header block (header edits stay).
   SMFIR_REPLBODY needs it. Implementation for `packages/haraka/src/smtp/body.ts`:

   ```ts
   replaceBody(bytes: Uint8Array): void {
     const head = this.#slice(0, this.#bodyStart)
     this.#chunks.length = 0
     this.#chunks.push(Buffer.concat([head, Buffer.from(bytes)]))
     this.#size = (this.#chunks[0] as Buffer).length
     this.#tree = null
   }
   ```

   `@haraka/external` already calls both when present (`src/milter/modify.ts`), so no change on my side follows.
   Row for docs/wp0/changes.md: `| <date> | core (message.ts) | HeaderEditor.insert, MessageBody.replaceBody | milter
   SMFIR_INSHEADER at a position and SMFIR_REPLBODY | HeaderEditor/MessageBody implementations (haraka, test kits) |`

## packages/haraka (s-server): load the clients by name

Add `milterPlugin` (and later `policyPlugin`, `mtaHooksPlugin`) from `@haraka/external` to `builtinPlugins` in
`create-server.ts`, and `"@haraka/external": "*"` to `packages/haraka/package.json`, so `config/plugins` can name
`milter`. Until then library mode passes them in `plugins`.

## package.json (root scripts)

- `"conformance:milter": "node conformance/external/milter-blackbox.ts"`

## CHANGELOG.md (Unreleased)

- feat(external): milter client (protocol v6)
- feat(external): Postfix policy delegation client

## Noticed, not changed (s-server)

- `RemoteInfo.host` is `'Unknown'` when the PTR lookup fails (session.ts, v3's text); WP0 says null. `@haraka/external`
  treats both as no name.
