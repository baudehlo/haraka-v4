# x-outhooks status

Task: v3 plugins that register outbound hooks crashed in v4 (no compat object in a delivery context, so every
attempt deferred 451 when such a plugin was loaded); `LegacyHMailItem` was only a type; `pre_send_trans_email` never
ran. Decisions: [DECISIONS.md](DECISIONS.md).

## Done

- `v3Hooks` (`packages/kernel/haraka/src/legacy/hooks.ts`): one table of every hook v3.4.2 runs, with v3's call shape and
  verdict reading. `legacyPluginDefinition` uses it; `paramsFor` is gone (X1).
- `HMailItem` (`packages/kernel/legacy/src/hmail.ts`) over the delivery attempt; `mxHosts` (v3 `get_mx` answers through
  `HarakaMx`); `deferredParams`, `bounceParams`, `deliveredParams` (X2, X4).
- v3 verdicts: `send_email` DELAY; `get_mx` OK/DENY/DENYSOFT; `deferred` OK drops, DENYSOFT `<s>` reschedules;
  `bounce` non-CONT suppresses the DSN (X3–X5). WP0 change: `deferred` + `tempfail`, `bounce` decide + `discard`.
- Outbound: `bounce` runs before the DSN; a `deferred` `retryAfter` sets the next attempt; an `lmtp` MX uses the LMTP
  transport (X6, a separate bug the org runs found).
- `pre_send_trans_email` runs on relayed mail before the core enqueue (X7); `send_trans_email` keeps notes (X8).

## Tests

- `packages/kernel/haraka/test/legacy-hooks.test.ts`: walks the whole table (a one-method plugin per hook through the real
  kernel and server hook table), then the hmail surface and each hook's verdicts. Before the fix, the walk failed on
  `send_email`, `get_mx`, `deferred`, `bounce`, `delivered` (5 of 6 outbound rows; checked against the pre-fix source).
- `packages/kernel/haraka/test/legacy-outbound.test.ts`: one v3 plugin on every outbound hook through `createServer`, SMTP in,
  the outbound runner and a sink: routing, delivered params, bounce suppression (no DSN queued), deferred drop,
  DELAY then delivery, `pre_send_trans_email` header edit reaching the wire; notes through `queueSender`.
- `packages/services/outbound/test/runner-hooks.test.ts`: LMTP MX, `bounce` discard, `deferred` `retryAfter`.

## Org plugins through v4 outbound

`node docs/x-outhooks/harness/run.ts <npm-root> <redis host:port>` (npm root with the plugins below; Redis in a
throwaway container). Each run: SMTP in, outbound, a scripted SMTP/LMTP sink. Results: `harness/results.json`.

| Plugin (npm, version) | Hooks exercised | Result | Notes |
|---|---|---|---|
| `relay` 1.0.3 | `get_mx` (`force_routing`, `host:port`) | works | |
| `recipient-routes` 1.4.0 | `get_mx` (file routes: `smtp://` per domain, `lmtp://` per address) | works | LMTP needed X6 |
| `qmail-deliverable` 1.4.1 | `rcpt` (fake qmail-deliverabled: vpopmail dir), `queue` → `outbound.send_trans_email`, `get_mx` from `hmail.todo.notes` | works | needed X6 and X8 |
| `limit` 1.3.3 | `send_email` (DELAY over `[outbound] far.test=1`), `delivered`/`deferred`/`bounce` decrement | works | 3 messages, one delayed; Redis counter back to 0 |
| `outbound-rate-limit` 1.0.3 | `send_email`, `delivered`/`deferred`/`bounce` | works | keys on `hmail.domain`, which v3's HMailItem never had (`outbound-rate-limit:undefined` in v3 too) |
| `vmta` 0.5.9 | `queue_outbound`, `pre_send_trans_email` | as v3 (`on_error=continue`) | both hooks throw in v3.4.2 as well: `headers.hasOwnProperty` on haraka-email-message's null-prototype headers, and an undefined `outbound`. Default on_error answers 451 |
| `elasticsearch` 8.2.1 | `delivered`, `deferred`, `bounce` | **does not run** | registers its hooks after an async ES ping, after `register()` returns. v4 reads a v3 plugin's hooks once at load; v3 accepted late `register_hook`. Not fixed here (see Gaps) |
| `dkim` 1.3.3 | `pre_send_trans_email` | not run | the `dkim` config/plugins name loads the native verifier (parity.md); signing is native `dkim_sign` |

## Gaps

- Late `register_hook` (after `register()` returns) is not seen: elasticsearch's outbound and `reset_transaction`
  logging never runs. Fix needs the kernel to re-plan a plugin's chains; asked the parent.
- `pre_send_trans_email` does not run for mail sent with `outbound.send_email`/`send_trans_email`, nor for DSNs (X7).
- `hmail.path` is null; `bind_helo`/`notes.outbound_helo` are ignored; `bounce`'s Error has no `mx` or
  `deferred_rcpt` (v4's bounce event carries the reply and recipients only).
- `todo.notes` edits last for the attempt; v3 kept them in memory across retries of one process.

## Re-run

```sh
node --test --test-force-exit packages/kernel/haraka/test/legacy-hooks.test.ts packages/kernel/haraka/test/legacy-outbound.test.ts packages/services/outbound/test/runner-hooks.test.ts
mkdir /tmp/x-outhooks-npm && cd /tmp/x-outhooks-npm && npm init -y && npm i --ignore-scripts haraka-plugin-relay \
  haraka-plugin-recipient-routes haraka-plugin-qmail-deliverable haraka-plugin-elasticsearch haraka-plugin-limit \
  haraka-plugin-outbound-rate-limit haraka-plugin-vmta
docker run -d --rm --name x-outhooks-valkey -p 127.0.0.1::6379 valkey/valkey   # docker port x-outhooks-valkey 6379
node docs/x-outhooks/harness/run.ts /tmp/x-outhooks-npm 127.0.0.1:<port>
```
