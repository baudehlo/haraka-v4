# Shared-file requests (x-v3audit)

## `CHANGELOG.md`
Add under Unreleased (each entry < 50 chars, Conventional Commit, imperative mood):
- `fix(outbound): preserve LMTP replies on drop`
- `fix(smtp): cap reply bytes and pending cmds`
- `fix(smtp): return 503 on bare/repeat AUTH`
- `fix(wire): pause replies on write backpressure`
- `fix(wire): redact client and non-b64 SASL logs`
- `fix(status): refuse XCLIENT-relayed local`
- `fix(status): validate queue ids before store`
- `fix(lmtp): deliver cross-domain lmtp.ini alias`
- `fix(legacy): support IPv6 zone IDs with . or -`
- `fix(body): accept \r\r\n header separator`
