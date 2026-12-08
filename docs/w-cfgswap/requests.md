# w-cfgswap requests

## CHANGELOG.md

- refactor: use @haraka/config/schema (N44)

## Upstream

- haraka/haraka-config: push branch `schema-email-address` (commit 3f66e18, in `/Users/matt/Dev/haraka-config-merge`),
  `fix(schema): parse email with @haraka/email-address`, and release it. Until then the `email` field takes
  `a@b..example`, `a.@example.com` and `<a@example.com>` and refuses `"a b"@example.com`. Its one v4 user is
  auth.ini `[bootstrap] operator`.
