# t-compat STATUS

v3-compat and protocol leftovers (branch `t-compat`, from main 9505c0a0). One commit per item, each with a test that
failed before the fix.

## Done

1. **Legacy header folds.** `LegacyHeader.add`/`add_end` (`packages/kernel/haraka/src/legacy/compat.ts`) unfolded the
   value before storing it, so a v3 plugin that re-added a header it had read with `get()` wrote it on one line, and
   the trailing `\n` of that value became a stray fold. Now it does what v3 `Header.add` did (`trimNewlines`,
   `foldContinuations`): the folds stay, trailing line breaks go, a bare CR/LF becomes a fold (still one field: the
   bare-CR injection test in units.test.ts stays green). Also aligned with the v3 `Header` (a parity test in
   units.test.ts now compares the views against the real haraka-email-message `Header` for the same lines and
   edits): `get_decoded`/`headers_decoded` have no trailing `\n` (v3 `decode_header` strips the line breaks and
   appends nothing), and `get`/`headers` drop a fold that starts right after the colon (`\s*` in v3's parse).
   The message as written already kept the folds it arrived with (`Headers.render()`); legacy.test.ts now proves
   it end to end, with a plugin edit in the middle. Docs: v3-to-v4.md, internals-v3-to-v4.md.
   Not changed (surfaced): v3 `Header.add` Q-encodes a non-ASCII value (`libmime.encodeWords`); the compat passes it
   through as UTF-8. A plugin that adds a folded value with `\r\n` and reads it back sees `\n` in the compat view.

2. **IMAP date-time with a bare one-digit day.** `DATE_TIME` (`packages/protocols/imap/src/parser/values.ts`)
   required `SP DIGIT` or `2DIGIT`, so `APPEND "6-Dec-2026 01:02:03 +0000"` got `BAD … Invalid date-time`. The day
   is now `6`, `06` or ` 6` in both `DATE_TIME` (APPEND) and `DATE` (SEARCH dates), which is the lenient union of
   RFC 9051 `date-day` and `date-day-fixed`. Two spaces or three digits stay BAD. Tests: parser.test.ts (both
   forms, padded and bare, plus the rejects) and an end-to-end APPEND in session-edges.test.ts. README: parser bullet.

3. **CLI edge cases** (two commits).
   - `haraka -c <missing dir>` (`packages/kernel/haraka/src/cli.ts`): `main` now answers `config directory <dir> does
     not exist (haraka quickstart <domain> writes one)`, exit 1, before `runDaemon`; before, it booted on defaults,
     made `<dir>/queue` and died with an ENOENT stack writing `admin.token`. Test: cli.test.ts (the message, and
     that the directory still does not exist).
   - `haraka config check` on an existing directory without config files: `config directory <dir> has no config files
     (…)`, exit 1 (dot files and subdirectories do not count; one `me` file passes). Test: cli.test.ts.
   - `haraka auth <bad command>` (`packages/services/auth/src/cli.ts`): the command shape (name, arity, `user role`
     roles, `user passwd --password-stdin`) is checked by `usageProblem` right after argument parsing; the usage
     prints and nothing is opened (`runAuthCli` used to create `<dir>/data/directory.sqlite` first: the repo's own
     `data/` was made by cli.test.ts). `UsageError` and the per-case `need()` calls are gone. Test: auth cli.test.ts
     (nine bad commands, the directory stays empty). READMEs: haraka CLI block, auth CLI block, v3-to-v4.md step 1.
