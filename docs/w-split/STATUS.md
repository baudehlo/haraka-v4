# w-split status

The npm split of docs/npm/PUBLISHING.md (decision N45; plan in PLAN.md).

- Done: `haraka` is the MTA and `haraka-suite` (`packages/kernel/suite`) extends it through `HarakaExtension`;
  `@haraka/sasl` split from `@haraka/auth`; the local delivery seam, sender verdict, SRS and `junkNote` in
  `@haraka/queue`; submission rights in `@haraka/core/submission`; `test/package-split.test.ts` guards the split.
- Done: the native `spf` skips private client IPs as v3 did (DMARC then has DKIM only).
- Done: outbound's DSN signer falls back to dkim_sign.ini `keys_dir` like `dkim_sign`; no boot warning without
  `@haraka/onboard/dkim`.
- Open: a smoke test of packed, built tarballs (PUBLISHING.md "Before the first release").
