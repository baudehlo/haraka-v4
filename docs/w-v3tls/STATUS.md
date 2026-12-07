# w-v3tls status

Outbound TLS features from Haraka v3 #3676–#3678, #3682 and the haraka/ocsp work (docs/x-v3audit/AUDIT.md row 32,
docs/v3sync-in/FINDINGS.md).

| Item | State | Where |
| --- | --- | --- |
| `bare_lf=normalise` collapses a CR run before LF | done | `server-engine.ts` `#scan`; the run counts against the line limit |
| outbound `[tls] mode=required` (v3 `tls=`, queue-file `force_tls`) | done | `tls-policy.ts`, `client-policy.ts` `planTls` |
| TLS host lists by MX name, address, CIDR (v3 tls.ini `[outbound]`) | done | `hostPolicy`, N41 |
| `get_mx` answer's `tls` per MX (v3 `mx.tls`) | done | `hostPolicy`, legacy `mxHosts` |
| outbound client certificate (v3 tls.ini `[outbound] key`, `cert`) | done | `[tls] key`, `cert`, N42 |
| OCSP stapling (v3 `requestOCSP`) | done | `packages/kernel/haraka/src/ocsp.ts`, `tls.ini ocsp_stapling` |

Open: smtp_forward/smtp_proxy `tls=` (#3676) and their per-domain `tls` on `get_mx` (#3678); v4 reads their
`enable_tls` only.
