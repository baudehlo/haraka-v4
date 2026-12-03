# sec-deep-r3: Requests for shared root files

## CHANGELOG.md entries

- `fix(wire): guard COMPRESS=DEFLATE against zip bombs`
- `fix(managesieve): drop STARTTLS pre-TLS bytes & re-arm timer`
- `fix(deliver): bound alias DAG/fan-out and sanitize Sieve reject`
- `fix(jmap): cap PushSubscriptions, check P-256, live sharee rights`
- `fix(legacy): validate config-memo paths & strip proto keys`
- `fix(auth): reject fragment/userinfo in loopback redirect_uri`

## Optional README note (outside exclusive ownership)

- `packages/protocols/jmap/README.md`: mention the default 20-subscription per-account cap on `PushSubscription` (`WebPushOptions.maxSubscriptions`) and 10 s default Web Push HTTP timeout.
