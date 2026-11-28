# WP0 interface changes

Each row: date, package, change, why, who is affected.

| Date | Package | Change | Why | Affected |
| --- | --- | --- | --- | --- |
| 2026-11-28 | core (`plugin.ts`) | `CheckDefinition.when` predicate is typed through a method signature (`WhenPredicate<Ctx>`), so its parameter is bivariant | A check with a typed `when` predicate did not fit `AnyPluginDefinition` (function-typed properties are contravariant), so the loader could not hold it | none: same accepted values |
| 2026-11-28 | core | Added runtime exports: `createKernel`/`Kernel` (`abort`, `sameChains` beyond `HookKernel`), `HookTable`/`HookInfo`, `serverContext`/`sessionContext`/`transactionContext`, `resolveScope`, `compileRule`, logger/notes/results/services implementations | WP1 kernel implementation; `HookKernel` itself is unchanged | t1-smtp (sessions call the kernel), haraka |
