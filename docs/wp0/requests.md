# WP0: package.json and tooling requests

For the parent to apply on `main`. WP0 changed no package.json.

## Workspace dependencies (type imports; all `"*"` workspace versions)

| Package                 | dependencies                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `@haraka/config`        | `@haraka/core`                                                                             |
| `@haraka/wire`          | `@haraka/core`                                                                             |
| `@haraka/smtp`          | `@haraka/core`, `@haraka/wire`                                                             |
| `@haraka/auth`          | `@haraka/core`                                                                             |
| `@haraka/queue`         | `@haraka/core`                                                                             |
| `@haraka/message-index` | `@haraka/core`                                                                             |
| `@haraka/store`         | `@haraka/core`, `@haraka/config`, `@haraka/message-index`                                  |
| `@haraka/imap`          | `@haraka/core`, `@haraka/config`, `@haraka/message-index`, `@haraka/store`, `@haraka/wire` |
| `@haraka/legacy`        | `@haraka/core`, `@haraka/queue`, `@haraka/smtp`                                            |
| `@haraka/deliver`       | `@haraka/core`, `@haraka/auth`, `@haraka/message-index`, `@haraka/queue`, `@haraka/store`  |
| `haraka`                | `@haraka/core`, `@haraka/config`, `@haraka/queue`, `@haraka/store`, `@haraka/wire`         |

Later, when implementation starts: `@haraka/email-address` (core, legacy), `haraka-notes` and `haraka-results`
(legacy, 02 §5.3), `haraka-constants` (legacy).

## Root devDependencies

- `typescript` (the `tsc` CLI only; checked with 7.0.2) and `@types/node` (legacy uses `Buffer`,
  `NodeJS.WritableStream`).

## tsconfig used for the WP0 check

`target es2024`, `module`/`moduleResolution nodenext`, `strict`, `noEmit`, `allowImportingTsExtensions`,
`erasableSyntaxOnly`, `verbatimModuleSyntax`, `noUnusedLocals`, `types: ["node"]`, include `packages/*/src/**/*.ts`.

## Type tests

A `test/types/` (or per-package) set of `.ts` files compiled by `tsc` that pin the API: the 00 §4.2 sketches must
compile, and `@ts-expect-error` lines must fail (e.g. `connect` returning `discard`, a `defaults` key naming an
unknown finding value). Draft versions exist outside the repo at `/Users/matt/Dev/.wp0-tsc/examples/`; I can commit
them wherever the workspace agent wants test files.
