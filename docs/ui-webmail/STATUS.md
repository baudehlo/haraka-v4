# ui-webmail — Status

## Done

- Applied the Shared Haraka v4 Design System across `packages/services/webmail/ui/styles.css` for both Light (`#f5f6f8` canvas, `#ffffff` elevated panes, `#14171f` ink, `#2563eb` accent) and Dark (`#0c0e12` canvas, `#14171e` elevated panes, `#f1f5f9` ink, `#60a5fa` accent) themes.
- Unified every button and input onto the strict `28px` / `32px` / `36px` height scale, converted toolbar/header buttons to borderless ghost controls, and removed `filter: brightness(...)`.
- Replaced all fractional em heading multipliers (`18.2px`, `16.38px`, `19.6px`, `17.43px`) with the integer typographic scale (`11 / 12 / 13 / 14 / 16 / 18 / 22px`), negative title tracking, and `tabular-nums` on every count, badge, timestamp, and calendar time.
- Upgraded `ui/login.tsx` with the refreshed Haraka brand mark (`ui/favicon.svg`), subtitle, calm elevated card, radial canvas tint, and `36px` inputs/CTA while keeping all form labels intact.
- Refined the app rail (`ui/shell.tsx` styling: `1.65` stroke weight, left accent bar, elevated active pill) and sidebar (`36px` Compose CTA, pill unread badges, `11px` uppercase section headers).
- Elevated the virtualized message list (`ui/list.tsx`, keeping `ROW_HEIGHT = 64`): inset rounded row hover/selection highlights, crisp unread dot & typography contrast, and zero-shift hover quick-actions (Archive, Delete, Mark read/unread, Flag) gated by JMAP `myRights` and mailbox role.
- Refined conversation cards (`ui/reader.tsx`), invitation RSVP cards (`ui/invite.tsx`), compose footer/split send button, rich-text toolbar active states (`ui/rich-editor.tsx`), segmented Calendar controls & mini-month, Contacts split view, Filters rule cards, Settings sidebar/cards, and floating menus/dialogs.
- Updated `ui/favicon.svg`, `ui/icon.svg`, `ui/icon-maskable.svg`, `ui/index.html`, and `ui/manifest.webmanifest` to `#2563eb`.
- Rebuilt `packages/services/webmail/ui-dist/` via `npm -w @haraka/webmail run build:ui`.
- Upgraded `.avatar` to soft-tint circles with matching deep saturated ink (`light-dark(hsl(var(--h) 55% 91%), hsl(var(--h) 45% 23%))` / `light-dark(hsl(var(--h) 65% 27%), hsl(var(--h) 78% 82%))`), guaranteeing WCAG AA/AAA contrast across all 360 hues in light and dark modes.
- Consolidated `ui/styles.css` using `light-dark()` tokens with zero duplicate selectors per scope and zero Biome CSS lint warnings.
- Added design-system regression assertions in `e2e/layout.spec.ts` and `e2e/suite/apps.suite.ts` covering 1440×900 and 900×800 viewports in light and dark modes (zero horizontal overflow, integer heading sizes, 28/32/36px control heights, `.avatar` >=4.5:1 WCAG AA contrast, zero console errors).

## Gaps

- None.

## Verification commands

```sh
npm -w @haraka/webmail run build:ui
npm -w @haraka/webmail run typecheck:ui
timeout 120 npm run test:file -- packages/services/webmail/test/*.test.ts
npm -w @haraka/webmail run e2e
npm -w @haraka/webmail run e2e:suite
npm -w @haraka/webmail run e2e:filters
npm run ci
```
