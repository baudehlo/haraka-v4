# w-fwdtls status

smtp_forward/smtp_proxy `tls=` from Haraka v3 #3676 and #3678 (docs/x-v3audit/AUDIT.md row 32).

| Item | State | Where |
| --- | --- | --- |
| `tls=none\|opportunistic\|required\|verified`, `enable_tls`, `[tls]` host lists | done | `smtp-forward.ts` `forwardSchema`, `downstream.ts` `tlsModeFor`; N45 |
| a route's `tls` on its `get_mx` answer (#3678) | done | `smtp-forward.ts` `get_mx` |
