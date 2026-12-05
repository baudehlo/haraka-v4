# m-mtaauth STATUS

Branch `m-mtaauth` (worktree `haraka-v4-m-mtaauth`), from main a345df8d. Two items, one commit each.

## 1. Mail authentication on relaying sessions

Bug seen live: an iPhone ESMTPSA submission from a home IP was stamped `spf=fail … dmarc=fail (p=QUARANTINE)` and
Received-SPF, and to a local recipient would have been filed in Junk by the `junk` policy. The native checks ran on
outgoing mail.

- `spf`, `dkim`, `arc`, `dmarc` and `auth_results` read `<name>.ini [skip] relaying` and `auth` (both true; v3's spf
  plugin had the same keys, default false, but skipped private client IPs). A relaying or authenticated session gets no
  findings and no Authentication-Results or Received-SPF field; a field claiming our authserv-id is still removed.
- Tests: `packages/kernel/haraka/test/mailauth-relay.test.ts` through real SMTP sessions (AUTH PLAIN submission, a relay
  ACL, an unauthenticated control, a forged A-R field); `plugins/mailauth/test/mailauth.test.ts` for the `[skip]` keys.
  The test kit (`plugins/mailauth/test/support/kit.ts`, also used by the rspamd and clamav tests) fills the `[skip]`
  defaults the kernel's test kit does not apply; it still hands the other keys on raw, as before.
- Docs: plugins/mailauth/README.md, packages/kernel/haraka/v3-to-v4.md, docs/s-outbound/DECISIONS.md A19.

## 2. Calendar beyond the index window (docs/tf-protocols/FINDINGS.md, production behaviour)

- `@haraka/groupware/src/freebusy.ts`: `instancesOf`, `busyInstances` (index inside an object's window, the expander
  outside it), `fbTypeOf`, `zoneOffset`, `alarmTriggers`, `alarmReach`, `FREEBUSY_MAX_INSTANCES` (10,000). DAV's
  `calendar-data.ts` imports them instead of its own copies; `calendarIndex` uses `alarmTriggers`.
- CalDAV: a VALARM time-range beyond the window answers from the expanded instances' triggers (each from its own
  component, the range widened by the longest trigger) instead of matching every object; `busyPeriods` uses
  `busyInstances`. Cap: `dav.ini max_instances`, 403 max-instances past it (as before).
- Sharing view `GroupwareView.freeBusy` (JMAP `Principal/getAvailability`, CalDAV free-busy without `r`, the outbox for
  another user): expands beyond the window with the sharing service's `expander` (default `recurrenceExpander`). Cap:
  `FREEBUSY_MAX_INSTANCES`; past it the event is busy for the whole range. Floating instances inside the window are now
  read in the calendar's zone too (the view did not shift them).
- Tests: caldav.test.ts (VALARM beyond the window, hit and miss; the old assertion that a 2026 alarm matches a 2035
  range became `[]`), scheduling.test.ts (outbox free-busy five years on, and the cap),
  jmap/test/calendars/availability.test.ts (the matrix world's clock advanced five years: `MatrixWorld.advance`).
- Docs: READMEs of dav, store and groupware; docs/d4-dav/DECISIONS.md V44.

## Notes for the reviewer

- `@haraka/groupware` README still says "No recurrence expander: `RecurrenceExpander` is an interface only" and the
  dav README's "Limits and gaps" still says there are no CalDAV REPORTs: both predate D2 and d4-dav; left as they were.
