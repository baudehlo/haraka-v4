# IMAP conformance (08 §8 oracles)

Server under test: `conformance/imap/server.ts` (the real session and handler over store-sqlite + blob-fs, or the
memory drivers, with fixture SASL and the minimal LMTP of `conformance/imap/lmtp.ts`). All numbers below are from
2026-11-29 on branch s-imap-conf (macOS, 12 cores, shared machine at load 18-36). Re-run commands use ports of the
s-imap-conf range; any free ports work.

## imaptest stress

10 clients, `default.mbox` from imaptest's `src/tests` (MIT, input only), `dovecot/imaptest` as a container.

| run                          | store  | errors | error classes                                                         |
| ---------------------------- | ------ | ------ | --------------------------------------------------------------------- |
| 60 s, before the fix         | memory | 8473   | `FETCH failed: NO [EXPUNGEISSUED]` (7863), `FETCH2 failed: ...` (610) |
| 60 s, Dovecot 2.4 (baseline) | -      | 0      | -                                                                     |
| 28.5 min, after the fix      | memory | 0      | none (961463 commands, 108060 logins)                               |
| 120 s, after the fix         | sqlite | 0      | none (66771 commands)                                                |

The memory soak was planned as 30 min; the server process was killed with its batch job at 28.5 min, and only
connection-refused errors follow. The 30-min sqlite soak was dropped for machine load (swap full); server RSS stayed
at 240-440 MB through the memory soak.

The only error class was a FETCH of a message another session had expunged: we answered tagged NO (RFC 2180 4.1.2),
imaptest counts every tagged NO to FETCH as an error. Fixed in s-imap: FETCH by sequence number answers
`OK [EXPUNGEISSUED]`, UID FETCH plain OK (RFC 2180 4.1.3, RFC 9051 6.4.9), as Dovecot does.

```sh
node conformance/imap/server.ts --port 23540 --lmtp-port 23541 --store sqlite --data /tmp/stress --level warn &
docker run --rm --name s-imap-conf-stress -v $PWD/conformance/work/imaptest-src/src/tests:/tests:ro \
  dovecot/imaptest:latest host=host.docker.internal port=23540 user=imaptest pass=pass \
  mbox=/tests/default.mbox clients=10 secs=1800 2> stress.err
```

`conformance/imaptest/run.ts --mode stress` runs the same container without a name; `stressClasses` sorts the errors.

## Dovecot differential replay

`conformance/dovecot/diff.ts` delivers imaptest's corpus (180 messages) over LMTP to both servers, replays
`dovecot/script.ts` (87 commands) and compares normalised, then canonicalised replies. Documented differences, each
with its RFC reason: `conformance/imap/dovecot-expected.json` (the runner accepts `{ command, reason }` entries).

| run                          | differ after normalising | after canonical ordering | unexplained |
| ---------------------------- | ------------------------ | ------------------------ | ----------- |
| first run                    | 43                       | 36                       | 36          |
| LMTP adds Return-Path, CRLF  | 32                       | 24                       | 3 bugs      |
| after the s-imap fixes       | 30                       | 22                       | 0           |
| same, sqlite store           | 30                       | 22                       | 0           |

Harness fixes (`conformance/imap/lmtp.ts`): Return-Path is added at final delivery (RFC 5321 4.4) and a bare LF becomes
CRLF, as Dovecot's LMTP stores it; without them every size and header differed.

Server bugs found and fixed in s-imap: `STORE ... FLAGS.SILENT` echoed FETCH (RFC 9051 6.4.6); SEARCH BODY/TEXT did not
look inside message/rfc822 parts (RFC 9051 6.4.4); a failed SELECT under QRESYNC sent no `[CLOSED]` (RFC 7162 3.2.11);
DELETE of a mailbox with inferiors said `[CANNOT]` for `[HASCHILDREN]` (RFC 9051 6.3.5).

```sh
docker run -d --name s-imap-conf-dovecot -p 127.0.0.1:23600:31143 -p 127.0.0.1:23601:31024 \
  -v $PWD/conformance/dovecot/dovecot.conf:/etc/dovecot/dovecot.conf:ro dovecot/dovecot:latest
node conformance/imap/server.ts --port 23512 --lmtp-port 23513 --store memory &
node conformance/dovecot/diff.ts --ours 23512,23513 --user diffa --reference 23600,23601 --reference-user <unused name> \
  --tests conformance/work/imaptest-src/src/tests --expected conformance/imap/dovecot-expected.json
docker rm -f s-imap-conf-dovecot
```

Each run needs a reference user without mail (Dovecot keeps mail per user) and a fresh `--ours` server.

## Crash test through the store

`conformance/crash/imap.ts`: kill -9 at a random 20-200 ms under 2 LMTP loops, APPEND and MOVE both ways, then
`conformance/imap/verify.ts` (StoreService.verify over the data directory) and the ImapLedger check after each restart.

| iterations | failures | verify failures | acknowledged: LMTP / APPEND / MOVE | mean kill |
| ---------- | -------- | --------------- | ---------------------------------- | --------- |
| 300        | 0        | 0               | 143 / 73 / 891                     | 111 ms    |

```sh
node conformance/crash/imap.ts --iterations 300 --verify "node conformance/imap/verify.ts --data /tmp/crash" -- \
  node conformance/imap/server.ts --port 23520 --lmtp-port 23521 --store sqlite --data /tmp/crash --level warn
```

`server.ts` retries a listen on EADDRINUSE for 5 s: a test run elsewhere on the machine took the LMTP port once
between a kill and the restart, which ended the first loop.

## Model-based tests

`conformance/model/imap.ts` (08 §6.1 store invariants, three concurrent sessions per step, restarts are kill -9) through
`conformance/imap/model.ts`, and `conformance/model/sessions.ts`, the untagged-response timing model: four sessions
(plain, CONDSTORE, two QRESYNC) on one mailbox; random APPEND, COPY, STORE (seq/UID, .SILENT), EXPUNGE, MOVE, FETCH,
SEARCH, NOOP, IDLE around another session's change and QRESYNC re-SELECT, one at a time from random sessions. Every
untagged response is replayed against the session's view: sequence numbers (EXISTS before any FETCH of a new message,
the UID of each FETCH in its slot), no EXPUNGE/VANISHED while answering FETCH/STORE/SEARCH or with no command in
progress (RFC 9051 7.5.1), VANISHED and never EXPUNGE under QRESYNC (RFC 7162 3.2.10.2), MODSEQ (and UID under QRESYNC)
in every FETCH not answering a FETCH (RFC 7162 3.2.4), MODSEQ never dropping per UID, no flag change at the same MODSEQ,
FETCH flags equal to the model's, EXISTS pushed during IDLE, VANISHED (EARLIER) on re-SELECT, and the full view after
NOOP.

| model                    | target                 | runs x max steps | steps | result |
| ------------------------ | ---------------------- | ---------------- | ----- | ------ |
| store invariants         | server.ts sqlite       | 200 x 30         | -     | pass   |
| session timing           | server.ts memory       | 200 x 40         | 3706  | pass   |
| session timing           | server.ts sqlite       | 200 x 40         | 3559  | pass   |
| session timing (no IDLE push check) | Dovecot 2.4 | 100 x 40         | 1779  | pass   |

Dovecot passing shows the model asks nothing an RFC-conforming server does not do, except the IDLE push timing: Dovecot
pushes another session's new message later than 200 ms, so its run uses `--idle-push-ms 0`.

```sh
node conformance/imap/model.ts --runs 200 --steps 30 --seed 1 --store sqlite
node conformance/model/sessions.ts --port 23550 --user imaptest --pass pass --runs 200 --steps 40 --seed 1
node conformance/model/sessions.ts --port 23600 --user <unused> --pass pass --runs 100 --steps 40 --idle-push-ms 0
```

CI: `packages/protocols/imap/test/conformance-model.test.ts` (about 15 s): the store model on sqlite (4 x 12), the timing model on
an in-process `startImap` (12 x 30), the same model against six planted response bugs behind a rewriting proxy, and the
oracle's rules on hand-written response streams. `packages/protocols/imap/test/conformance-harness.test.ts` covers `server.ts`,
`lmtp.ts` and `verify.ts`.
