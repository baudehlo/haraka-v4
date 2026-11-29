# s-sieve STATUS

Branch `s-sieve`. Owns `packages/sieve` (`@haraka/sieve`), `packages/managesieve` (`@haraka/managesieve`, sub-agent
branch `s-sieve-managesieve`), `conformance/sieve/**`. Decisions: [DECISIONS.md](DECISIONS.md). Requests to other
owners: [requests.md](requests.md).

## Done

- **Parser and compiler** (`src/lexer.ts`, `src/ast.ts`, `src/compile.ts`): RFC 5228 §8 lexical structure (quoted
  strings with escapes, `text:` with dot-stuffing, `#` and `/* */` comments, K/M/G numbers), the generic grammar,
  then a table-driven check of every command and test against its extension: tags, tag groups, argument types,
  comparators (`i;octet`, `i;ascii-casemap`, `i;ascii-numeric`, `i;unicode-casemap`), relational operators, date
  parts, zones, header names, regex keys, variable names and namespaces, encoded-character. Errors carry line and
  column. Never throws (`compile()` returns `{ ok: false, error }`).
- **Interpreter** (`src/interpreter.ts`, `src/match.ts`, `src/message.ts`, `src/date.ts`): implicit keep, stop,
  if/elsif/else, all tests and actions below, match variables, flags, editheader on a run-local header copy, include
  with globals/return/once/optional and loop/depth detection, conflict rules, runtime errors → implicit keep with the
  original header. Seams for duplicate, mailboxexists, specialuse_exists, include, spam/virus, lists, environment.
- **Extensions**: fileinto, reject, ereject, envelope, encoded-character, imap4flags, variables, relational, body
  (`:raw`, `:content`, `:text`), vacation, vacation-seconds, copy, mailbox, special-use, date, index, editheader,
  include, duplicate, spamtest, spamtestplus, virustest, regex (draft), subaddress, enotify (mailto), extlists,
  ihave, environment, comparator-i;ascii-numeric, comparator-i;unicode-casemap.
- **Limits**: script bytes, nesting, tokens, steps (commands + tests + comparisons), redirects, actions, include
  depth, variable length; linear-time regex and wildcard matching (RE2 via `re2js`, MIT).
- **Delivery** (`src/runner.ts`, `src/vacation.ts`, `src/notify.ts`, `src/tracking.ts`, `src/forward.ts`,
  `src/srs.ts`, `src/services.ts`): `createSieveRunner` fills `@haraka/deliver`'s `SieveRunner`: the active script
  from the script store, vacation (RFC 5230 §4.5-§5 checks, `<>` sender, NOTIFY=NEVER, per handle+sender tracking),
  mailto notifications (RFC 5436), duplicate tracking after a successful run, JMAP VacationResponse, redirect loop
  guard. `createQueueForward` (deliver's `forward` seam: outbound queue, SRS0/SRS1 sender), `createQueueSender`,
  `srsForward`/`srsReverse`, `sieveDeliverySeams(services)` for the server.
- **Storage** (`src/storage.ts`): `ScriptStore` + `metadataScriptStore` (account METADATA), `sieveScriptStoreRef`,
  RFC 5804 response codes as error codes, quotas (scripts, bytes, name length).
- **JMAP Sieve** (`src/jmap.ts`): `SieveScript/get`, `/set` (create/update/destroy, onSuccessActivateScript,
  onSuccessDeactivateScript, invalidSieve, sieveIsActive, alreadyExists+existingId, tooLarge, overQuota), `/query`,
  `/validate`; `sieveCapabilities`. To be mounted by s-jmap (requests R3).
- **Tests**: 91 golden cases from the RFC examples (`conformance/sieve/golden.ts`, run by
  `packages/sieve/test/golden.test.ts`); unit tests per module; a fast-check fuzz (3000 arbitrary strings, 3000
  Sieve-shaped token sequences: compile and run never throw, the step budget holds) plus pathological inputs (deep
  nesting, exponential-regex patterns, 200-star globs) finishing in milliseconds; delivery end to end through
  `createDeliverService` with the in-memory store and queue (fileinto :create, discard, reject, runtime error, redirect
  with SRS and the loop guard, vacation once per period, refusals, JMAP vacation, duplicate, include, notify).

- **ManageSieve** (`packages/managesieve`, RFC 5804): sans-IO engine, session with every command plus
  UNAUTHENTICATE, SASL through `saslServiceRef`, STARTTLS, `managesieveService` (`[listener:managesieve]` in
  managesieve.ini, default 127.0.0.1:4190 starttls), provides `sieveScriptStoreRef`. Details:
  [managesieve.md](managesieve.md).

## Gaps

- editheader changes do not reach the stored or redirected copy until deliver accepts an `edit` action (R1b).
- Runner log lines use the process logger until deliver passes its per-copy logger (R1a).
- Server wiring (R2), JMAP mounting (R3) and the suite (R4) are other owners'; until R2 lands the server delivers
  with `keep` only. The end-to-end through examples/suite waits for R2.
- Not implemented: mime/foreverypart/extracttext, metadata/servermetadata, imapsieve, `redirect :list`,
  `:notify`/`:ret` DSN tags on redirect, enotify methods other than mailto, extlists back ends (only the seam).
- Pigeonhole's `.svtest` suite is LGPL and was not used (clean-room); the golden set is our own from RFC examples.

## Numbers (2026-11-29)

- `packages/sieve` + `packages/managesieve`: 264 tests, about 6 s at concurrency 2. Coverage of both `src` trees:
  lines 99.9%, branches 98.2%, functions 99.5%; `conformance/sieve`: 100%.

## Re-run

```sh
node --test --test-concurrency=2 packages/sieve/test/*.test.ts packages/managesieve/test/*.test.ts
node --test --test-concurrency=2 --experimental-test-coverage --test-coverage-include='packages/sieve/src/**' \
  --test-coverage-include='packages/managesieve/src/**' packages/sieve/test/*.test.ts packages/managesieve/test/*.test.ts
```

## Sources

RFC 5228, 5229, 5230, 5231, 5232, 5233, 5173, 5183, 5235, 5260, 5293, 5429, 5435, 5436, 5463, 5490, 5804, 6131,
6134, 6609, 7352, 8579, 9661, 4790, 5051, 3894, 3834, 6068; draft-ietf-sieve-regex-01; the SRS convention
(Shevek's SRS paper, format only). No Sieve implementation's source was read; no `.svtest` file was opened.
