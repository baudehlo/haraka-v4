# Dovecot black-box differential: ACL and NAMESPACE

`node packages/protocols/imap/test/dovecot-acl-diff.ts` starts Dovecot 2.4.5 (`dovecot/dovecot:latest`, config
[dovecot-acl.conf](dovecot-acl.conf): ACL plugin, `vfile`, shared namespace `Other Users/$user/`) in a container on
127.0.0.1:53143 and a createServer with the sharing cast, runs one script as `alice` (owner) and `bob` (grantee `lrs`)
against both and prints the replies side by side. Run 2026-11-30; Dovecot's source was never read (07 §10a.3).

Same on both: SETACL/DELETEACL/GETACL/MYRIGHTS for the owner and the grantee, `+`/`-` modifiers, BAD for an unknown
letter, MYRIGHTS of a grantee (`lrs`), GETACL/SETACL without `a` (`NO [NOPERM]`), STATUS, PERMANENTFLAGS (`\Seen`
only for `lrs`), per-user `\Seen` via STORE, `NO [NONEXISTENT]` for a missing shared mailbox, `NO [NOPERM]` for CREATE
without `k`, the other-users prefix in NAMESPACE.

Differences, each a deliberate choice:

| Command | Dovecot | Haraka | Why (DECISIONS) |
| --- | --- | --- | --- |
| SELECT with `lrs` | `[READ-WRITE]` | `[READ-ONLY]` | RFC 4314 §5.2 MUST (its Example 1 is exactly `lrs` with per-user `\Seen`); \Seen stays settable (I7) |
| STORE `+FLAGS (\Flagged)` with `lrs` | `OK`, nothing stored | `NO [NOPERM]` | DESIGN §6 imap.store.keyword; RFC 4314 §4 asks for OK only when some flag may be set |
| LISTRIGHTS without `a` | answers | `NO [NOPERM]` | RFC 4314 §4: LISTRIGHTS needs `a` |
| LISTRIGHTS for the owner | `""` + every right optional | every right required | DESIGN §5.1, SH4 (I12) |
| SETACL on the owner | `OK`, the owner's rights shrink to `alr` | `NO [CANNOT]` | SH4: the owner holds every right and is never in an ACL |
| DELETEACL of an unknown identifier | `OK` | `NO [NOPERM] Not a share target` | SH6: one answer for every non-target (I13) |
| GETACL order | grantees, then the owner | the owner first | presentation (I11) |
| rights letter order | `lrwstipekxacd` | `lrswipkxteacd` | `RIGHT_ORDER` in `@haraka/core` |
| NAMESPACE shared | `NIL` | `(("Shared Folders/" "/"))` | configuration: this Dovecot has no public namespace (I4) |
| LIST `Other Users/alice/*` | nothing | `Other Users/alice/INBOX` | configuration: Dovecot needs `acl_sharing_map` to list other users |
| GETQUOTAROOT | BAD (no quota plugin) | the owner's root | configuration (I14) |
| `[CLOSED]` on re-SELECT without QRESYNC/rev2 | sent | not sent | RFC 7162 §3.2.11 asks for it only with QRESYNC |
