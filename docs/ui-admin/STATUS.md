# ui-admin: STATUS

Branch `ui-admin`. Elevates `@haraka/admin-ui` onto the Shared Haraka v4 Design System while keeping every existing route, ARIA contract, CSP header, and server behavior intact. Decisions: [DECISIONS.md](DECISIONS.md).

## Completed

- **Shared Haraka v4 Design System (`ui/styles.css`):**
  - Light canvas (`#f5f6f8`), elevated surfaces (`#ffffff`), hairline borders (`rgba(15, 23, 42, 0.08)`), royal indigo accent (`#2563eb`), and crafted dark mode (`#0c0e12` / `#14171e` / `#60a5fa`).
  - Strict typographic scale (`11px`, `12px`, `13px`, `14px`, `16px`, `18px`, `22px`) and `tabular-nums` on every count, metric, badge number, and timestamp.
  - Strict 3-tier control height scale: `28px` (`.small`), `32px` (default), `36px` (`.lg` login CTAs), with clear button hierarchy (`.primary`, elevated secondary, borderless `.ghost`, `.danger`, `.danger-solid`).
  - Zero `!important` rules; reduced-motion support; mobile slide-out drawer with backdrop and Escape-to-close.
- **Icons & theme switcher (`ui/icons.tsx`, `ui/theme.ts`, `ui/app.tsx`, `ui/main.tsx`, `ui/favicon.svg`):**
  - Original zero-dependency 16px stroke SVG icons for every navigation section and toolbar control.
  - Grouped sidebar sections (`Overview`, `Directory`, `Operations`, `Account`) inside the single `<nav id="nav" aria-label="Sections">`.
  - Brand mark + title in the top bar, compact `system` / `light` / `dark` theme toggle persisted in `localStorage` (`admin.theme`, setting `data-theme` on `<html>`), avatar user chip, and subtle ghost Sign out button.
- **Dashboard (`ui/dashboard.tsx`):**
  - 4-tile KPI summary strip (Health with status dot, Messages in, Open connections, Queue items) preserving all `data-metric` attributes and `aria-label` landmarks.
  - Health checks with status dots, row dividers, and right-aligned pills; Traffic & Queue cards with right-aligned `tabular-nums` rows (removed the dead "not exported yet" row); collapsible "All metrics" disclosure with series count, monospace metric names, and pill-styled labels.
- **Login & TOTP (`ui/login.tsx`):**
  - Centered elevated card (`14px` radius), Haraka brand mark, `36px` inputs and full-width CTAs, clean "or" divider before Passkey sign-in.
- **Data screens & shared widgets (`ui/widgets.tsx`, `domains.tsx`, `dns.tsx`, `accounts.tsx`, `groups.tsx`, `aliases.tsx`, `tenants.tsx`, `queue.tsx`, `bans.tsx`, `certificates.tsx`, `me.tsx`, `connected.tsx`, `sharing.tsx`):**
  - Crisp table headers (`11px` uppercase semibold), `10px 14px` cell padding, row hover, monospace emails/domains/IPs/queue IDs, clean empty states, and inline action alignment.
  - Inline pill `ConfirmButton` (replaces browser `<fieldset>` chrome), icon + copied-state `CopyButton`, elevated floating toast pill.
- **E2E tests (`e2e/`):**
  - Disambiguated `Sign out` button selector (`exact: true`) from `Sign out everywhere` on `/me` (pre-existing strict-mode collision from `sec-auth2`).
  - Added tests for theme toggle persistence and Dashboard KPI summary strip.

## Verification

Re-run commands:

```bash
npm -w @haraka/admin-ui run build:ui
npm -w @haraka/admin-ui run typecheck:ui
timeout 120 npm run test:file -- packages/services/admin-ui/test/*.test.ts
npm -w @haraka/admin-ui run e2e
npm run ci
```

## Gaps

None.
