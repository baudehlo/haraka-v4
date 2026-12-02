# d3-gwstore requests to other owners

| To | Request |
| --- | --- |
| parent (root `CHANGELOG.md`) | Add: `feat(store): groupware store on all drivers`, `feat(store-sqlite): groupware tables (schema v3)`, `feat(store-postgres): groupware tables (schema v2)` |
| parent (`coverage.config.json`) | Add `groupware-tables` to the store-sqlite full set: `packages/storage/store-sqlite/src/{driver,tables,group-commit,schema,codec,groupware-tables}.ts` (it is at 100%) |
| s-server | Compose `createGroupwareService` and provide `groupwareServiceRef` as in [README.md](README.md#composing-it-s-server): the store driver's `.groupware`, a notifier instance of its own, `ensureAccount`, `storageQuota`, `dav.ini` limits and defaults |
| s-imap, deliver (D28) | The account STORAGE usage (IMAP QUOTA, deliver's quota check) should add the groupware bytes: `GroupwareAccountRow.storage`, readable through a `GroupwareStore` API that does not exist yet; say if you want `usage()` on `GroupwareStore` |
| D2 | `GroupwareServiceOptions.parse` takes your `GroupwareParser.parseObject` with the row's window for `haraka store verify` |
