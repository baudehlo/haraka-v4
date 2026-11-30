# x-flaky requests to other owners

| # | To | Request | Why |
| --- | --- | --- | --- |
| R1 | parent (root `package.json`) | `test` script: add `--import=./tools/coverage/blocking-stdio.ts` after `--test-force-exit` | `npm test` loses test reports the same way `test:coverage` did (STATUS §5) |
| R2 | parent (`CHANGELOG.md`) | `fix(test): keep every test report under --test-force-exit`, `fix(queue): watch the directory before the first scan`, `fix(groupware): refuse control characters and a second UID` | changes relative to main |
| R3 | d4-dav | CalDAVTester errors/8 and errorcondition/PUT/5 should now pass; update `conformance/dav/expected.json` | R5 is done |
