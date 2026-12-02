# sec-access requests (shared files)

CHANGELOG.md entries:

- fix(auth): tenant admins write only own-tenant ids
- fix(auth): a login cannot equal another's address
- fix(jmap): check a client Sender on submission
- fix(jmap): MDN/send checks its From per send
- fix(dav): parse Authentication-Results for iMIP
- fix(store): enforce the quota on every write
- fix(sieve): vacation :from must be one own address
- fix(auth): WebSocket cookie handshakes need same origin

`packages/kernel/haraka/src/store-service.ts`: one option added (`quota` from the directory), for SA4.
