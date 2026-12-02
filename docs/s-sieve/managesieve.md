# ManageSieve (RFC 5804) — `@haraka/managesieve`

## What is built

- `src/engine.ts` — a sans-IO `Engine<ManageSieveInput, ManageSieveEvent>` (`@haraka/wire`). It parses CRLF lines
  (bare LF accepted), atoms, numbers (32-bit), quoted strings (`\"`, `\\`; NUL/CR refused) and literals (`{n+}` and
  `{n}`). It emits `command`, `auth-response`, `protocol-error`, `tls`, `timeout` and `closed` events and takes
  `response` and `challenge` inputs. Each final response is paired with the oldest unanswered command. That is how the
  engine knows when STARTTLS (upgrade, discard pipelined bytes), AUTHENTICATE (end SASL mode, arm `auth-idle`),
  UNAUTHENTICATE (clear `auth-idle`) and LOGOUT (close) finish.
- `src/encode.ts` — response encoding: `quoted` when the value fits (≤ 1024 octets, no NUL/CR/LF), else
  `literal-s2c`; `OK/NO/BYE [(CODE arg)] [text]`.
- `src/session.ts` — `createManageSieveHandler` (`ProtocolHandler`), one `ManageSieveSession` per connection:
  - capabilities: IMPLEMENTATION, SASL (from `SaslService.mechanisms` for the current TLS state), SIEVE, STARTTLS
    (`tls=starttls` listener, before TLS and before AUTHENTICATE), MAXREDIRECTS, NOTIFY "mailto" (when `enotify` is
    offered), OWNER (once authenticated), VERSION "1.0", UNAUTHENTICATE;
  - CAPABILITY, LOGOUT, NOOP (with TAG), STARTTLS (capabilities re-issued after the handshake, §2.2), AUTHENTICATE
    (initial response, base64 continuations as quoted or literal strings, `*` abort, final data in `(SASL "…")`),
    HAVESPACE, PUTSCRIPT, LISTSCRIPTS, SETACTIVE (`""` deactivates), GETSCRIPT, DELETESCRIPT, RENAMESCRIPT,
    CHECKSCRIPT, UNAUTHENTICATE;
  - script errors are the store's `ScriptError` codes (NONEXISTENT, ALREADYEXISTS, ACTIVE, QUOTA/MAXSCRIPTS,
    QUOTA/MAXSIZE, BADNAME); compile errors are `NO "line N: …"` from `@haraka/sieve` `compile`;
  - any other failure (store, SASL exchange throwing) is `NO (TRYLATER)` and logged at error (the 4xx rule, 00 §9.1);
  - every line is logged through `conn.log` (connection id), origin `managesieve`.
- `src/service.ts` — `managesieveService` (also exported as `service`, so `config/services` can name
  `@haraka/managesieve`). Mount `managesieve`; SASL from `saslServiceRef` (required); scripts from
  `sieveScriptStoreRef`, else `metadataScriptStore(storeServiceRef)`, which it then provides. `drain()` sends
  `BYE (TRYLATER)` to idle sessions and to busy ones after their command; `health()` reports the session count.
- `src/config.ts` — `managesieve.ini`:

  | key                         | default    | meaning                                                         |
  | --------------------------- | ---------- | --------------------------------------------------------------- |
  | `main.implementation`       | `Haraka`   | IMPLEMENTATION capability                                       |
  | `main.max_line`             | `8KB`      | octets of one command line, literals not counted                |
  | `main.max_auth_failures`    | `3`        | failed AUTHENTICATE commands before BYE                         |
  | `main.auth_idle`            | `30m`      | inactivity timeout once authenticated                           |
  | `main.max_pipelined`        | `64`       | unanswered commands before parsing (then reading) stops         |
  | `main.max_redirects`        | `4`        | MAXREDIRECTS                                                    |
  | `main.extensions`           | (all)      | SIEVE capability and what scripts may `require`                 |
  | `scripts.max_size`          | `256KB`    | only when this service creates the store                        |
  | `scripts.max_scripts`       | `64`       | ditto                                                           |
  | `scripts.max_name`          | `512`      | ditto (octets)                                                  |
  | `[listener:managesieve]`    | see below  | host, port, tls, proxy_trusted; read by the server              |

## Decisions

| Decision | Why | Main alternative | How to change |
| --- | --- | --- | --- |
| Accept `{n}` from the client like `{n+}`, with no continuation. | RFC 5804 defines only `{n+}` for c2s and has no continuation response; a lenient read costs nothing. | Refuse `{n}` as a syntax error. | `tokenize` in `engine.ts`. |
| Without `[listener:managesieve]` the mount listens on `127.0.0.1:4190`, `tls=starttls`. | Enabling the service alone should not expose a port to the network; 4190 is the IANA port (§1.8). | `0.0.0.0`, like the SMTP schema default. | `DEFAULT_LISTEN` in `service.ts`, or add the section. |
| The service reads `[listener:managesieve].tls` itself to decide on STARTTLS. | `ConnectionInfo` does not carry the listener's TLS mode, and the server reads the same section. | A TLS-mode field in `ConnectionInfo` (`@haraka/wire`). | `service.ts`. |
| Parsing stops behind AUTHENTICATE and STARTTLS until they are answered. | §2: these end a pipelined group; bytes after a STARTTLS OK are discarded (no plaintext injection into TLS). | Parse ahead and replay. | `#hold` in `engine.ts`. |
| An overlong line is `BYE` and closes; an oversized literal is `NO (QUOTA/MAXSIZE)` after its bytes are skipped (not buffered). | After an overlong line the framing is unknown; a literal's length is known, so the session can continue. | BYE for both. | `#overlong` / `#segment` in `engine.ts`. |
| Max literal = script limit + 1 KiB. | A PUTSCRIPT literal is the only large input. | A separate setting. | `LITERAL_SLACK` in `service.ts`. |
| Idle: the listener's idle timeout (default 300 s) applies before authentication; `auth_idle` (default 30 min, the §1.2 floor) after, as engine timer `auth-idle`, re-armed per command. | §1.2 allows a shorter pre-auth timeout and requires ≥ 30 min after. | One timer for both states. | `ManageSieveSession.onEvent` `timeout`; `EngineOptions.authIdleMs`. |
| `temporary` SASL failures and `*` aborts do not count towards `max_auth_failures`; `too-many-attempts` is BYE at once. | Neither is a wrong password. | Count every NO. | `#failure` in `session.ts`. |
| An identity with `account: null` fails AUTHENTICATE (`NO "Authentication failed"`). | Scripts are stored per account. | Allow login and refuse script commands. | `#step` in `session.ts`. |
| An unoffered mechanism (e.g. PLAIN before TLS when the SASL service filters it) is `NO`, without ENCRYPT-NEEDED. | The session cannot tell "needs TLS" from "unknown" through `SaslService`. | Ask the service per mechanism. | `#authenticate`. |
| Atoms are accepted where strings are expected (`AUTHENTICATE PLAIN`, bare base64 responses). | Lenient input; the RFC grammar only requires strings. | Strict strings. | `bytesOf` in `session.ts`. |
| BADNAME is sent as a response code. | Unknown response codes must be tolerated by clients (§1.3); it tells the client why. | Plain NO. | The store's `ScriptError` code. |
| Error text is English and no LANGUAGE capability is sent (`i-default`, §1.7). | One language for now. | — | — |

## Gaps

- No SASL security layers (only TLS): no mechanism here negotiates one. SCRAM-SHA-1 (the RFC 5804 MUST) depends on
  what `@haraka/auth` registers; this package passes through whatever `SaslService.mechanisms` offers.
- STARTTLS is advertised from the listener setting, not after checking that a certificate loads (§1.7 SHOULD).
- An initial response with a mechanism that sends the first challenge is not refused here (§2.1 MUST); the mechanism
  decides.
- No WARNINGS, REFERRAL, LANGUAGE or RFC 6609 (`include` global scripts); no diagnostics_channel session marks.
- No `CHECKSCRIPT`/`PUTSCRIPT` warnings for MAXREDIRECTS: `max_redirects` must match the delivery runner's limit by
  hand.
- The engine re-buffers with `Buffer.concat` on each chunk: a 256 KiB literal in 1460-byte segments copies about 23 MB.
  Measured fine; a chunk list would remove it.

## Numbers

- Tests: 25 (engine 11 incl. a fast-check chunk-invariance property with 300 runs, whole/split/byte-at-a-time; TCP
  session 11 incl. STARTTLS with the test certificate and a log-ID check; service 3 incl. `createServer`).
- Coverage of `packages/protocols/managesieve/src`: lines 100%, branches 98.6%, functions 100%.
- Engine parse rate (M-series laptop, Node 24): 40 000 commands (PUTSCRIPT with a 1 KiB literal + NOOP), 22.4 MB:
  ~120 k commands/s, ~65 MB/s with 64 KiB chunks; ~110 k commands/s with 1460-byte chunks.

## Re-run

```sh
node --test packages/protocols/managesieve/test/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/protocols/managesieve/src/**' packages/protocols/managesieve/test/*.test.ts
npx biome check packages/protocols/managesieve
```

## Sources

RFC 5804 (ManageSieve), RFC 5228 (Sieve), RFC 4422 (SASL), RFC 4616 (PLAIN), RFC 5435/5436 (enotify, NOTIFY "mailto"),
RFC 2277 (i-default). No server source was read.
