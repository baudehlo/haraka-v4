# @haraka/external

Out-of-process plugins for Haraka v4 (decision 4C): a milter client, a Postfix policy-delegation client and an MTA
Hooks client. All three read `config/external.ini`; name the plugins in `config/plugins` where they should run:

```
milter
policy
mtahooks
```

Design decisions: `docs/x-milter/DECISIONS.md`.

## Milter (`[milter.<name>]`)

The Sendmail milter protocol v6, as Postfix speaks it. Milters run in file order; the first refusal wins.

```ini
[milter.rspamd]
; or inet:11332@127.0.0.1, inet6:…, unix:/run/rspamd/milter.sock
socket = inet:127.0.0.1:11332
stages = connect,ehlo,mail,rcpt,data
; connect, each command, and end of message (re-armed by progress)
timeout_ms = 10000
; or continue
on_error = tempfail
```

A failed milter (refused, timed out, broken) gets `on_error` for the rest of the session: `tempfail` answers 451 4.7.1
(421 at connect), `continue` skips it.

## Policy delegation (`[policy.<name>]`)

```ini
[policy.postgrey]
socket = unix:/run/postgrey.sock
; mail, rcpt or data
stage = rcpt
timeout_ms = 10000
; 451 4.3.5 Server configuration problem, or continue
on_error = tempfail
```

OK and DUNNO have no opinion; REJECT, DEFER, DEFER_IF_PERMIT, `NNN text`, HOLD, DISCARD, PREPEND, REDIRECT, BCC, WARN
and INFO are honoured.

## MTA Hooks (`[mtahooks.<label>]`)

draft-degennaro-mta-hooks-02 at the inbound stages. The label is the registration label scanners see in `decidedBy`.

```ini
[mtahooks.spam]
; or registration = https://…/v1/registrations
discovery = https://scanner.example/.well-known/mta-hooks
; or cert = / key = (client certificate); ca = private CA files
token = ${env:SCANNER_TOKEN}
stages = data
properties = /session,/envelope,/message,/rawMessage
grant[] = /action
grant[] = /response
grant[] = /message/headers
grant[] = /ext/org.example.spam max=4096
filter = {"authenticated": false}
; or tempfail
on_failure = continue
timeout_ms = 5000

[mtahooks.local]
; NDJSON lines carrying the draft's objects
socket = unix:/run/scanner.sock

[mtahooks.child]
; Haraka runs it under --permission, socket in HARAKA_MTAHOOKS_SOCKET
command = node /opt/scanner/index.js
allow_fs_read = /opt/scanner
restart = on-failure
```

A grant line is `path [values=a|b*] [max=N] [relax]`. Without `relax` a scanner can only make processing stricter.

## Testing against references

- `node conformance/external/milter-blackbox.ts`: Rspamd's milter proxy in a container (Docker).
- `node conformance/external/policy-server.ts [port]`: a greylisting policy server.
- `node conformance/external/reference-scanner.ts`: an MTA Hooks scanner (HTTP; NDJSON when run by Haraka).
