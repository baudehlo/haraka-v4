# w-split status

The npm split of docs/npm/PUBLISHING.md (decision N46; plan in PLAN.md).

- Done: `haraka` is the MTA and `haraka-suite` (`packages/kernel/suite`) extends it through `HarakaExtension`;
  `@haraka/sasl` split from `@haraka/auth`; the local delivery seam, sender verdict, SRS and `junkNote` in
  `@haraka/queue`; submission rights in `@haraka/core/submission`; `test/package-split.test.ts` guards the split.
- Done: the native `spf` skips private client IPs as v3 did (DMARC then has DKIM only).
- Done: outbound's DSN signer falls back to dkim_sign.ini `keys_dir` like `dkim_sign`; no boot warning without
  `@haraka/onboard/dkim`.
- Checked: `npm pack` of `haraka` lists no suite dependency; with packed packages of this bin layout, a local
  `haraka-suite` install gives `npx haraka` (suite CLI through the hand-over) and `npx haraka-suite` without npm
  warnings, and `npm i -g haraka haraka-suite` gives both commands. A `haraka` bin in haraka-suite as well failed `npm i
  -g haraka-suite` next to an installed `haraka` (EEXIST), so only `haraka` declares it. examples/suite and
  examples/clients (`--local`) start; the quickstart e2e passes.
- Open: a smoke test of the real packed, built tarballs needs the `@haraka/*` dependencies published or packed together
  and `dist/` (Node does not strip types under node_modules); PUBLISHING.md "Before the first release".
