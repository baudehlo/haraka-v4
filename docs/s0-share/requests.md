# s0-share requests (shared root files)

| # | File | Request | Why |
| --- | --- | --- | --- |
| R1 | `coverage.config.json` `full` | add `packages/kernel/core/src/rights.ts` and `packages/protocols/imap/src/namespace.ts` (both at 100% now; `packages/storage/store/src/**` and `packages/protocols/dav/src/privileges.ts` are already listed) | pure security logic: the rights algebra and the namespace parser |
| R2 | `docs/decisions/README.md` | add `- [docs/s0-share/DECISIONS.md](../s0-share/DECISIONS.md): sharing: rights model, access layer, per-user state, protocol surfaces, enforcement matrix` | the decisions index |
| R3 | `CHANGELOG.md` | `- feat(sharing): rights model and access-layer contract` and `- feat(sharing): enforcement matrix and generator` | changes relative to main |
