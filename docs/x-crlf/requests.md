# x-crlf requests (shared root files)

## CHANGELOG.md

- fix(auth): refuse control characters in credentials
- fix(vpopmaild): refuse CR/LF and spaces in logins
- fix(legacy): drop vendored v3 auth_vpopmaild
- feat(core): add assertLineSafe and assertHeaderField
- fix(jmap): validate EmailSubmission envelope
- fix(smtp): refuse control chars in client commands
- fix(haraka): HeaderEditor allows folding only
- fix(external): milter NUL cannot split fields
- fix(message-index): decoded words stay one line
- fix(sieve): drop addresses with control chars
- fix(groupware): refuse controls in content lines
- fix(dav): refuse iMIP addresses with controls
- fix(core): log line breaks keep the id
