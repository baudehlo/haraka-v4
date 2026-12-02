# s1-store requests (shared root files)

| # | File | Request | Why |
| --- | --- | --- | --- |
| R1 | `CHANGELOG.md` | `- feat(store): sharing service, views, per-user state`, `- feat(store): share index and sharing rows`, `- feat(auth): directory principals for sharing`, `- fix(auth): shared accounts never authenticate` | changes relative to main |
| R2 | `docs/decisions/README.md` | add `- [docs/s1-store/DECISIONS.md](../s1-store/DECISIONS.md): sharing build: per-user state, sharing rows, share index, delivery rights` | the decisions index |
| R3 (done by s1-store, parent's go-ahead) | `packages/kernel/haraka` CLI | `haraka store verify` calls `services.get(sharingServiceRef).verifyIndex(accounts, repair)` for the accounts it verifies, and prints the problems | SH15: the share index is repaired by verify |
