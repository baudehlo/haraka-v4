# npm-latest requests

## CHANGELOG.md

- refactor: @haraka/config is now @haraka/settings
- fix(testing): kit uses haraka-results
- fix(haraka): v3 is_private/is_local via net-utils
- fix(onboard): group ACME names by PSL domain
- fix: validate email with @haraka/email-address
- fix: RFC 5322 dates from @haraka/utils, no GMT
- refactor: one CIDR list and IPv4 unmapping helper
- fix: unmap hex IPv4-mapped IPv6 addresses
- feat(legacy): v3 plugins get the @haraka/* 2.x libs
- fix(legacy): restore haraka-results for v3 plugins
- chore(haraka): drop the unused haraka-config dep
