# mobile STATUS

Issue #7, "Webmail looks bad on mobile". The screenshot is the list zoomed in about 1.23×: 16/13, iOS Safari's zoom on
focus of the 13 px search field, which it keeps after the field loses focus. Zoomed, the page is wider than the screen
and scrolled: avatars cut at the left, the pager at the right, the top bar off the top.

## Done

- Viewport meta: `viewport-fit=cover`; `.app`, the drawer and toasts pad `env(safe-area-inset-*)`. Pinch zoom stays.
- Fields are 16 px on phones and touch screens.
- Top bar on phones: folder drawer, search, Compose, account (help and settings are in the account menu).
- Conversation and compose take the whole screen; Close is first in compose's bar; long subjects wrap; the sender
  keeps the message card's width.
- 44 px touch targets in the top bar, toolbars, tabs, row avatars, folders, links and forms; settings tabs wrap.
- Tests: `e2e/phone.spec.ts` (fake server) and `e2e/filters/phone.filters.ts` (suite) on `iphone` (WebKit 393×852)
  and `android` (Chromium 360×780), light and dark: no page scroll either way, controls whole on screen and ≥ 44 px,
  no field under 16 px. All failed before the fix. Screenshots in `shots/` (`PHONE_SHOTS=1`).
- Desktop: screenshots of list, reader, compose, settings, filters, calendar and contacts at 1400, 1000, 900 and
  701 px wide are pixel-identical before and after (only the calendar's now line moved).

## Notes for others

- WebKit drops `Secure` cookies over plain http, and the suite runs without TLS; `phone.filters.ts` carries the
  session cookie by hand in WebKit. The server's cookie is unchanged.
- Not done: the calendar's controls on phones keep their desktop sizes.
