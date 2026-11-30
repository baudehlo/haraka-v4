# x-parity requests

## CHANGELOG.md (Unreleased)

- feat(legacy): ship the v3 bundled plugins
- feat(plugin-bundled): native toobusy and status
- fix(legacy): load scoped and subdirectory plugins
- fix(legacy): ignore extra next() arguments
- fix(legacy): pass v3 params to deny hooks
- fix(haraka): XCLIENT recomputes local/private
- fix(core): never resolve Node builtins as plugins
- feat(plugin-bundled): native smtp_forward and smtp_proxy
- feat(plugin-bundled): native queue/lmtp and auth/flat_file
- feat(plugin-bundled): native prevent_credential_leaks
- feat(outbound): SmtpClient.command and data
- feat(haraka): read v3 smtp.ini listen settings
- feat(haraka): v3 CLI -l, -o, --qlist, --qstat, --qunstick
- feat(haraka): SIGUSR2 restarts workers one by one
- feat(legacy): load v3 renamed plugin names
- feat(plugin-bundled): native auth_proxy and auth_bridge
- feat(plugin-bundled): native auth_vpopmaild
- feat(plugin-bundled): smtp_forward routes outbound mail
