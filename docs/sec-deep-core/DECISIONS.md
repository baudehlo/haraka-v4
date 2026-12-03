# sec-deep-core decisions

## D1: Shared `parseRequestUrl` choke point in `haraka`
- **Decision:** Export `parseRequestUrl(rawUrl, hostHeader, secure)` from `packages/kernel/haraka/src/http.ts` (and `haraka` root) and use it in both the shared HTTP/upgrade listener and `onboard`'s port-80 ACME listener.
- **Why:** Prevents `new URL(req.url, base)` from letting protocol-relative (`//evil/...`) or foreign absolute-form targets spoof `request.url` origin or trigger open redirects, while also returning 400 instead of 500 on malformed `Host` headers.
- **Alternative:** Patching each `new URL(req.url, ...)` call site independently.
- **How to change:** Update `parseRequestUrl` in `packages/kernel/haraka/src/http.ts`.

## D2: Prototype-key guards at RFC 6901 patch and config merge choke points
- **Decision:** Reject `__proto__`, `constructor`, and `prototype` (and check `Object.hasOwn`) in `packages/storage/groupware/src/codec/patch.ts` (`parentOf`/`setIfAbsent`) and `packages/kernel/config/src/resolve.ts` (`merge`/`resolveRefs`/`setPath`).
- **Why:** Protects all iCalendar/vCard `JSPROP`, JSCalendar `recurrenceOverrides`, and JSON/YAML config merges in one place per subsystem.
- **Alternative:** Stripping unsafe keys during JSON/iCalendar parsing only.
- **How to change:** Adjust `UNSAFE_KEYS` in those two files.

## D3: Unix socket permissions `0o600` and bounded IPC frames
- **Decision:** `chmod` store-sqlite and notify IPC Unix sockets to `0o600`, create `socketDir` with `0o700`, cap `FrameReader` at 128 MiB and `lineSplitter` at 256 KiB, and allow-list RPC method names in `serveDriver`.
- **Why:** Prevents local privilege/data access by other OS users on multi-user hosts and prevents corrupted/hostile IPC frames from exhausting memory or invoking inherited Object properties.
- **Alternative:** Relying on process umask and OS directory permissions alone.
- **How to change:** Adjust `MAX_FRAME_BYTES` in `store-sqlite/src/rpc.ts` or `DEFAULT_MAX_LINE` in `notify/src/link.ts`.

## D4: Strip `<head>` attributes in webmail sanitiser instead of changing the ReDoS-accepted `<head>` regex
- **Decision:** Strip all attributes from `HEAD` inside `afterSanitizeAttributes` in `packages/services/webmail/src/sanitise.ts`, keeping `/<head>([\s\S]*?)<\/head>/i` intact and matching `tools/redos/accepted.json`.
- **Why:** `<head>` attributes in email HTML serve no presentation purpose, stripping them prevents both the null-exec crash and DOM clobbering on `<head>`, and avoids modifying root `tools/redos/accepted.json`.
- **Alternative:** Replacing the regex with `indexOf` slicing and requesting a `tools/redos/accepted.json` removal.
- **How to change:** Replace `<head>` extraction in `packages/services/webmail/src/sanitise.ts` and update `tools/redos/accepted.json`.
