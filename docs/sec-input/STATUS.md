# sec-input status

Security review of untrusted input, parsers and resource exhaustion (task: sec-input). Findings: [FINDINGS.md](FINDINGS.md).
Decisions: [DECISIONS.md](DECISIONS.md).

## Done

- SI-1 ReDoS (High): 43 super-linear regex sites on untrusted input rewritten; gate `test/tools/redos.test.ts`
  (recheck over every literal in `packages/*/src`, reviewed exceptions in `tools/redos/accepted.json`).
- SI-2 Unbounded HTTP request bodies (High): `HttpMount.maxBodyBytes`, enforced by the shared listener.

## In progress / next

- Connection caps per listener and per IP (IPv6 by /64) on every TCP listener; SMTP message memory budget.
- JMAP standard-argument object limits checked once in dispatch (SieveScript and PushSubscription /get and /set
  ignored `maxObjectsInGet`/`maxObjectsInSet`).
- IMAP pre-auth literal budget; SMTP header-separator scan in `MessageBody`.

## Re-run

```sh
node tools/redos/check.ts                       # the ReDoS gate alone (about 5 s)
node --test test/tools/redos.test.ts packages/haraka/test/http-limits.test.ts
```
