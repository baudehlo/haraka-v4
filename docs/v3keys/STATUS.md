# Status (v3keys)

The last v3-compatibility gaps found by the Email It In port (`email-to-storage-haraka-v4/haraka/PORT-V4.md`, gaps 7
and 8), each with a failing test first (`packages/kernel/haraka/test/v3-keys.test.ts`).

| Item | PORT-V4 | Fix | Decision |
|---|---|---|---|
| A plugin's `<name>.timeout` cut at the 30 s phase deadline | gap 8 | a plugin's own timeout (`timeout_ms=`, `<name>.timeout`) is its deadline; `config/plugin_timeout` is read | N28 |
| v3 smtp.ini, connection.ini, outbound.ini and log.ini keys not read | gaps 3, 7 | read under their v4 keys (a set v4 key wins); `line_length` bounded 512–65536 | N29 |

Open: PORT-V4 gaps 5 (HTTP admin API on by default), 9, 12 and 14 (rest) are not config keys and are not in this branch.
