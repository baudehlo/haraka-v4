# x-v3doc decisions

| # | Decision | Why | Alternative | How to change it |
|---|---|---|---|---|
| V1 | Two files in `packages/kernel/haraka`: `v3-to-v4.md` (operator upgrade guide, moved from `docs/guide/upgrading-from-v3.md` with `git mv`, no stub) and `internals-v3-to-v4.md` (code map) | Matt S.'s naming; both sit beside the package they describe and link to each other at the top | Keep the guide under `docs/guide/` | Move the files and fix the links (`git grep v3-to-v4`) |
| V2 | v3 references use v3.4.2 line numbers (`hmail.js` `try_deliver:324`); v4 references use names only | v3.4.2 is a fixed release, so its lines never move; v4 lines change with every commit | v4 line numbers | Edit the tables |
| V3 | Line counts appear once, in the "Where things live" table, dated | The brief asked for sizes; one dated table limits the rot | No counts | Re-run `wc -l` and update the date |
| V4 | Gaps found while mapping are documented and reported, not fixed (v3 outbound hook plugins crash on a delivery context; `pre_send_trans_email` never runs) | Ownership: this task owns only the docs | Fix in packages/kernel/haraka | See STATUS.md |
