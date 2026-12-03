# sec-deep-proto requests

## CHANGELOG.md entries

- `fix(jmap,external): block prototype pollution in patch`
- `fix(imap): protect internal /private/vendor/haraka metadata`
- `fix(dav): enforce tenant isolation in principals and scheduling`
- `fix(sieve): bound string interpolation and edited message size`
- `fix(jmap): cap push channels, ping floor, filter depth and uploads`
- `fix(mcp): guard draftId destruction and admin path segments`
- `fix(ban,clamav,external): bound KV entries and reply buffers`

## Adjacent finding outside exclusive ownership

- `packages/storage/store/src/sharing/service.ts:317`: `resolveGrantee` calls `decodeURIComponent(last)` without a `try/catch`. DAV now guards its inputs before calling `resolveGrantee`, but guarding `decodeURIComponent` directly inside `@haraka/store`'s `resolveGrantee` would protect all other callers as well.
