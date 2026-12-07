# stream: status

- Design: `DESIGN.md` (reviewed; scope narrowed, DECISIONS.md ST6).
- Built: encrypted spool past `spool_after` (ST1, ST2), socket backpressure (ST3), budget spills (ST4), bounded
  header parse (ST5). Benchmarks: RESULTS.md. `npm run ci` passes.
- Built on this branch (item 6): the spool shared as `@haraka/core/spool` (ST7), streaming in deliver over
  `deliver.ini max_in_memory` (ST7), the at-DATA refusal check reading the body through its stream (ST8), LMTP-in
  spooling like SMTP (ST9). Tests: a 64 MB delivery under a 16 MiB heap bound, and the same stored bytes and Sieve
  results in memory, spooled and re-opened. Results: RESULTS.md. `npm run ci` passes.
- Built on `w-sievestream`: Sieve runs on a message over `max_in_memory` through its stream (ST10): header block
  only in memory, body values decoded in windows, editheader/replace/enclose streamed into deliver's `edit`. Tests: the
  memory/spooled/re-opened equivalence over every extension that reads the message, a 64 MB message with a script under
  a 16 MiB heap bound. Results: RESULTS.md. `npm run ci` passes.
- Not here: live readers, the spool as the queue file (ST6).
