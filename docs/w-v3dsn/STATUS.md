# w-v3dsn status

Two v3-parity gaps found by Email It In (its haraka/PORT-V4.md gaps 14 and 17).

| Item | State | Where |
| --- | --- | --- |
| v3 plugins' `pre_send_trans_email` on DSNs, TLS reports and `outbound.send_email` mail (haraka-plugin-dkim signs bounces again) | done | `sendTransEmail` in `packages/kernel/haraka/src/legacy/outbound.ts`, outbound `beforeQueue`, N47 |
| `haraka -o -c <dir>` from another working directory found no `<dir>/plugins` | done | `main` in `cli.ts` sets `HARAKA` for every command; legacy `projectRoot` reads it |

Checked with the real plugin: `node docs/w-v3dsn/harness/dkim-dsn.ts <npm-root>` (npm install haraka-plugin-dkim@1.3.3)
prints `dkimtest.example v3sel pass` (mailauth); without the fix the DSN carries no signature.
