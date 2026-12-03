# ui-polish-r2 — Status

Branch `ui-polish-r2`. Final WCAG AA contrast and UX polish pass across `@haraka/webmail` and `@haraka/admin-ui`. Decisions: [DECISIONS.md](DECISIONS.md).

## Completed

- **WCAG AA contrast tokens (0 `<4.5:1` gaps in light & dark mode):**
  - Added `--accent-ink: light-dark(#1d4ed8, #93c5fd)` and `--danger-fg: light-dark(#ffffff, #0b1220)` across both Webmail and Admin UI.
  - Darkened light-mode `--muted` to `#566070` (dark `#94a3b8`) and light-mode `--danger` to `#b91c1c`.
  - Applied `--accent-ink` to active mailbox links, active tabs, Admin active nav links, Admin `.avatar`, badges, and links.
- **Webmail UX polish (`packages/services/webmail/ui/**`):**
  - Calm centered empty states with 36px outline icons, crisp titles, and compact keyboard-shortcut hints (`c` Compose · `/` Search · `?` Shortcuts) in `reader.tsx`, `list.tsx`, `contacts.tsx`, and `filters.tsx`.
  - Framed light paper surface for `.html-body iframe` so dark-ink HTML emails stay readable in dark mode; refined `.remote-bar` inset banner.
  - Search bar focus expansion (`600px -> 660px`), subtle focus ring, and idle `/` shortcut keycap hint (`.search-kbd`) hidden when focused or typing.
- **Admin UI UX polish (`packages/services/admin-ui/ui/**`):**
  - Shared `Breadcrumb` component across Domain Detail, Domain Setup Wizard, Account Detail, Group Detail, and Queue Detail while preserving existing link accessible names.
  - Shared `EmptyState` component with icon, title, and optional detail across Domains, Accounts, Groups, Aliases, Tenants, Queue, Bans, Certificates, Connected apps, Passkeys, Delegation, and DKIM keys.
  - Refined DNS Records summary strip (`N required` / `N optional` badges + zone-file copy), Doctor check status strip, and aligned monospace `.dns-val` code blocks with Copy buttons.
  - Consolidated `packages/services/admin-ui/ui/styles.css` onto `light-dark()` tokens with 0 duplicate top-level selectors, 0 `!important`, and 0 `brightness()`.
- **Regression tests (`packages/services/{webmail,admin-ui}/e2e/**`):**
  - Added alpha-composited WCAG AA (`>= 4.5:1`) visible-text contrast checks (`assertWcagContrast`) in light and dark mode across Webmail (`e2e/layout.spec.ts`, `e2e/suite/apps.suite.ts`) and Admin UI (`e2e/nav.spec.ts`).

## Verification

- `npm -w @haraka/webmail run build:ui && npm -w @haraka/webmail run typecheck:ui` — pass
- `npm -w @haraka/admin-ui run build:ui && npm -w @haraka/admin-ui run typecheck:ui` — pass
- `npm -w @haraka/webmail run e2e` — 36/36 passed
- `npm -w @haraka/webmail run e2e:suite` — 34/34 passed
- `npm -w @haraka/webmail run e2e:filters` — 3/3 passed
- `npm -w @haraka/admin-ui run e2e` — 28/28 passed
- `npm run ci` — pass (licences 248/0 errors, lint, format:check, typecheck, untracked-guard, coverage gate ok, build)
