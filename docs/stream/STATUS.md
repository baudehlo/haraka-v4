# stream: status

- Design: `DESIGN.md` (reviewed; scope narrowed, see DECISIONS.md ST6).
- Built: encrypted spool past `spool_after` (ST1, ST2), socket backpressure (ST3), budget spills (ST4), bounded
  header parse (ST5).
- Next: A/B benchmark against `main`, full `npm run ci`. Item 6 (streaming deliver, LMTP, refusal check) is its own
  branch.
