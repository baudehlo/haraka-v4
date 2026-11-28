# WP0 interface changes

| Date | Package | Change | Why | Affected |
| --- | --- | --- | --- | --- |
| 2026-11-28 | message-index | `MimeParseProblem` gains `'header-limit'` | a header block over `MimeLimits.maxHeaderBytes` is cut; no existing value said so | anyone switching exhaustively on `MimeParseProblem` (none today) |
