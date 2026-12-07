# w-webfix STATUS

## Done

- **ShareNotification test** (`jmap/test/sharing-api.test.ts`). Two events in one millisecond tie on `created`; the
  random event id breaks the tie (RFC 8620 §5.5 leaves equal objects' order to the server). The test picks the grant
  and the revocation by their rights and checks the sort direction. With `Date.now` frozen over both shares the old
  test failed 6 of 10 runs, the new one 0 of 10; 30 runs of the file, 6 at a time beside a Playwright run: 30 passed.
- **Message source** (`webmail/src/source.ts`, `ui/source.tsx`). Reads the first MiB of the blob, decodes each line
  as UTF-8 when valid and byte for byte (windows-1252) otherwise, and ends a longer message with "Truncated at 1 MiB —
  Download .eml". The e2e test (3 MiB message, a raw `0xE9` in Subject) failed before: whole text, `Caf�`.
- **Calendar on phones** (`ui/styles.css`, 700 px media query). View, navigation and mini-month buttons are 44 px;
  the week's headings put the weekday over the date (seven days overflowed the grid before); the zone and "all day"
  labels fit the 42 px gutter. `e2e/suite/phone.suite.ts` checks day, week, month and agenda, the drawer, the event
  editor and popover on `iphone` and `android` (no page scroll, 44 px controls, 16 px fields); 10 of 12 failed
  before. The mini month's days are 44 px tall but a seventh of the drawer wide (about 31 px on a 360 px phone).
- **Safari return** (`JmapClient.push/wakePush`, `ui/page-return.ts`, `ui/main.tsx`, `ui/app.tsx`; webmail D25).
  The boot "Loading…" stays only while `boot()` waits for `config.json` and `/auth/session`; a request frozen with
  the page that never answers left it there for good. A start request is now retried after 15 s, and at once when
  the page is shown again (`pageshow` persisted, `visibilitychange`, `online`). Push drops a stream silent for 65 s
  (two pings), reconnects at once on `pageshow` persisted and on a return when a ping is overdue (35 s); `onOpen`
  resyncs every model. `e2e/resume.spec.ts` (WebKit and Chromium) loses the first request and simulates the
  return; all four tests failed before.

## Notes for others

- Not reproduced on a real iPhone: the cause is inferred. WebKit sends a service-worker-controlled page's requests
  through the worker (Playwright's `page.route` cannot see them there; the resume tests block the worker).
- A `model.start()` whose JMAP calls hang still leaves the mail list empty until a reload; JMAP calls have no timeout.
- `readEvents` hung when `onOpen` aborted the stream before reading began; it now cancels at once.
- `suiteLogin` in `e2e/phone.ts` carries the session cookie by hand in WebKit; `phone.filters.ts` uses it too.
