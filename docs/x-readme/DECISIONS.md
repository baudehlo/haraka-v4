# x-readme decisions

| # | Decision | Why | Alternative | How to change |
|---|---|---|---|---|
| R1 | Test command is `node --test 'packages/<name>/test/**/*.test.ts'` | Node 24 does not accept a bare directory argument (`node --test packages/x/test/` fails) | the task's `node --test packages/<name>/test/` | edit the Tests section |
| R2 | "Depends on / used by" lists workspace packages imported by `src/` (and service loading through `config/services`); test-only users are named as such | dependencies in package.json include dev-only edges | list package.json deps | edit each README |
| R3 | Gaps come from STATUS/DECISIONS only after checking the code; fixed ones are left out | several STATUS files predate later merges | copy STATUS verbatim | — |
