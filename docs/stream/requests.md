# stream: CHANGELOG requests

- feat(smtp): spool large bodies, encrypted
- feat(smtp): pause reading while the spool is behind
- fix(smtp): bound header parse without blank line
- refactor(core): share the encrypted spool as core/spool
- feat(deliver): stream messages over max_in_memory
- feat(smtp): refusal check reads the body stream
- feat(deliver): LMTP-in spools like SMTP
- feat(sieve): run scripts on streamed messages
