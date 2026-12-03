# CHANGELOG requests (v3sync-in)

- fix(smtp): keep the dot of .<CR> when normalising
- fix(legacy): stuff a dot after a bare CR in pipe
- fix(outbound): no AUTH on a cleartext session
- feat(auth_proxy): tls= policy, default verified
- fix(smtp_forward): go on after STARTTLS refusal
- fix(legacy): keep UTF-8 split across chunks
