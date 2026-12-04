# stream: status

- Design: `DESIGN.md` (reviewed; scope narrowed, DECISIONS.md ST6).
- Built: encrypted spool past `spool_after` (ST1, ST2), socket backpressure (ST3), budget spills (ST4), bounded
  header parse (ST5). Benchmarks: RESULTS.md. `npm run ci` passes.
- Next (own branch, item 6): streaming in deliver, the at-DATA refusal check and the LMTP server.
