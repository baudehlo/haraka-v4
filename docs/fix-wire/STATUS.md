# fix-wire STATUS

## Done

- **Wire hang (driver.test.ts 'applies backpressure inside a write-stream…').** Root cause: the test helper `Client.until` ran `/y{3000000}\r\nAFTER\r\n/` against a partial read. That backtracks quadratically, so a 2.9 MB partial read spins for hours in one synchronous call (DECISIONS D1). `until` now takes a string or a predicate only.
- **Driver leak, fixed.** A write-stream blocked on `drain` waited forever once the socket died, and its source was never cancelled. Regression test: 'cancels a stream blocked on drain when the peer leaves'. It fails before the fix.
- **Helper regression test.** 'waits on a large, partly-arrived reply in linear time' sets up a 3 MB partial read, which is the exact hang condition.
- **Postgres crash test.** It asserts durability plus `append > 0` (D2).
- **`ConnectTarget.servername` / `localAddress`** for s-outbound (D3). The row is in docs/wp0/changes.md.

## Gaps / notes for others

- packages/store-sqlite/test/crash.test.ts still asserts `counts.append > ITERATIONS` (twice). It has the same load flake, but I don't own that file. See requests.md.
- A write-stream to a peer that stops reading has no write-stall timer, so only the idle timeout bounds it. I didn't change this because it is outside the task.

## Re-run

- Wire tests: `node --test 'packages/wire/test/**/*.test.ts'`
- Stress (200× wire alongside `npm run ci` in a loop): `python3 docs/fix-wire/stress.py` (results go to /tmp/fixwire-stress/final.json).
