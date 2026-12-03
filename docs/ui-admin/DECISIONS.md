# ui-admin: decisions

Key decisions for the Haraka v4 Admin UI visual and UX upgrade.

**UA1. Inline SVG icon module (`ui/icons.tsx`).**
- Decision: Author a small original 16px stroke SVG icon set in `ui/icons.tsx` instead of adding a third-party icon package.
- Why: Zero dependencies, zero licence-gate surface, CSP-clean (no external loads or `data:` URIs), and matches `packages/services/webmail/ui/icons.tsx`.
- Alternative: Install `lucide-preact`.
- How to change: Replace `ui/icons.tsx` and update `<Icon name="..." />` call sites.

**UA2. Theme persistence (`ui/theme.ts`).**
- Decision: Store theme preference under `localStorage['admin.theme']` only when explicitly set to `light` or `dark`, leaving `localStorage` empty in default `system` mode.
- Why: Matches `packages/services/webmail/ui/theme.ts` and preserves `e2e/auth.spec.ts`'s assertion that a default session writes nothing to `localStorage` or `sessionStorage`.
- Alternative: Always write `'system'` on boot (would break the zero-storage invariant for default sessions).
- How to change: Edit `ui/theme.ts`.

**UA3. Sidebar grouping inside a single `<nav id="nav" aria-label="Sections">`.**
- Decision: Group navigation links visually into `Overview`, `Directory`, `Operations`, and `Account` headings (`aria-hidden="true"`) inside the single `<nav>` landmark, hiding empty groups automatically for tenant-admin and plain-user roles.
- Why: Gives operators clear information architecture while preserving exact `nav.getByRole('link')` order and accessible names across all roles.
- Alternative: Multiple `<nav>` landmarks per group.
- How to change: Edit `NAV_GROUPS` in `ui/app.tsx`.

**UA4. Remove dead "Messages out: not exported yet" dashboard row.**
- Decision: Omit the unbacked "Messages out / not exported yet" placeholder from the Traffic card.
- Why: Placeholder text degrades console polish and no test depends on it; outbound metrics can be added once exported by Prometheus.
- Alternative: Keep placeholder text.
- How to change: Add the row back in `ui/dashboard.tsx` once the server exports outbound message counters.

**UA5. Inline pill `ConfirmButton` without `<fieldset>` chrome.**
- Decision: Render the inline confirmation state as `<span class="confirm">` with a danger-tinted pill, prompt text, `Confirm` (`.danger-solid`), and `Cancel`.
- Why: Removes default `<fieldset>`/`<legend>` browser layout quirks in table cells while keeping the exact `Confirm`/`Cancel` buttons and accessible text inside the row.
- Alternative: Modal dialog confirmation.
- How to change: Edit `ConfirmButton` in `ui/widgets.tsx` and `.confirm` rules in `ui/styles.css`.

**UA6. Disambiguate `Sign out` selector in `e2e/`.**
- Decision: Pass `{ name: 'Sign out', exact: true }` in `e2e/support.ts`, `e2e/auth.spec.ts`, `e2e/me.spec.ts`, and `e2e/passkey.spec.ts`.
- Why: When `Sign out everywhere` was added to `ui/me.tsx` in `sec-auth2`, Playwright's non-exact `getByRole('button', { name: 'Sign out' })` collided on the `/me` page; `exact: true` targets the header button without changing any UI copy or weakening assertions.
- Alternative: Rename the `Sign out everywhere` button.
- How to change: Revert the `{ exact: true }` option in the four e2e files.
