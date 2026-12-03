# ui-polish-r2 — Decisions

## D1: Semantic `--accent-ink` and `--danger-fg` tokens across Webmail and Admin UI

- **Decision:** Add `--accent-ink: light-dark(#1d4ed8, #93c5fd)` for accent text on light/tinted surfaces (`--accent-soft`, `--sel`, `--bg`, `--page`) while keeping `--accent: light-dark(#2563eb, #60a5fa)` for solid fills and focus borders; darken light-mode `--muted` to `#566070` (dark `#94a3b8`) and light-mode `--danger` to `#b91c1c` with `--danger-fg: light-dark(#ffffff, #0b1220)`.
- **Why:** Achieves `>= 4.5:1` alpha-composited WCAG AA contrast on every text/badge/active-nav combination in both light and dark modes (e.g. active mailbox `Inbox` `4.24 -> 5.49+`, Admin active nav `4.37 -> 5.67`, Admin `.avatar` `4.13 -> 5.92`, Calendar tabs and Admin `.badge-muted` `4.35 -> 5.72`, danger badges `3.95 -> 5.30`, dark-mode danger solid buttons `2.77 -> 6.77`).
- **Alternative:** Darken `--accent` globally to `#1d4ed8` for fills as well. Rejected because `#2563eb` already passes `5.17:1` with white text on solid CTAs and keeps the brand royal-indigo fill crisp.
- **How to change:** Update the token values in `:root` of `packages/services/webmail/ui/styles.css` and `packages/services/admin-ui/ui/styles.css`.

## D2: Consolidate Admin UI theme tokens onto CSS `light-dark()`

- **Decision:** Replace the duplicated `@media (prefers-color-scheme: dark)` and `:root[data-theme="dark"]` blocks in `packages/services/admin-ui/ui/styles.css` with a single `color-scheme: light dark` `:root` token table using `light-dark()`, matching Webmail.
- **Why:** Eliminates duplicated dark-token definitions so token edits cannot drift between system-dark and explicit-dark modes, with zero duplicate top-level selectors.
- **Alternative:** Keep three separate `:root` blocks. Rejected to maintain token parity with Webmail and prevent future drift.
- **How to change:** Edit `:root` in `packages/services/admin-ui/ui/styles.css`.

## D3: Sandboxed HTML email paper frame in Webmail dark mode

- **Decision:** Keep the sanitized HTML email `<iframe>` on a framed crisp `#ffffff` paper surface (`color-scheme: light`, subtle `1px solid var(--line)` border, `6px` radius, `12px 16px 16px` outer inset padding inside `.html-body`).
- **Why:** Arbitrary HTML newsletters and emails hardcode dark ink colors and transparent backgrounds; forcing dark-mode CSS inversion breaks images/logos or yields black-on-dark-gray text, whereas a framed light paper canvas guarantees readable contrast without touching `src/sanitise.ts`.
- **Alternative:** Inject dark-mode override styles into `src/sanitise.ts`. Rejected because `webmail/src/**` is outside ownership and CSS overrides break rich HTML emails with partial inline colors.
- **How to change:** Adjust `.html-body` and `.html-body iframe` in `packages/services/webmail/ui/styles.css`.

## D4: Breadcrumbs preserve existing accessible link names

- **Decision:** Introduce a shared `Breadcrumb` component in `packages/services/admin-ui/ui/widgets.tsx` rendering `Parent / current` visually while preserving `aria-label` (e.g. `← All domains`) on the parent link.
- **Why:** Provides scannable detail-page orientation on Domains, Accounts, Groups, Queue, and the Domain Setup Wizard without breaking existing screen-reader or e2e link queries.
- **Alternative:** Change the accessible name to `Domains` and update every e2e spec. Rejected to preserve compatibility.
- **How to change:** Edit `Breadcrumb` in `packages/services/admin-ui/ui/widgets.tsx` and call sites in `domains.tsx`, `accounts.tsx`, `groups.tsx`, `queue.tsx`.

## D5: Preserve `.empty` text contract in Webmail message list

- **Decision:** Wrap the Webmail message-list empty state in `.empty-wrap` so `.empty` retains its exact text (`No flagged messages`, `No messages match your search`, etc.) while displaying the compact shortcut hint (`c` Compose · `/` Search · `?` Shortcuts) cleanly below it.
- **Why:** Preserves exact `.empty` `toHaveText(...)` assertions in `e2e/layout.spec.ts` and `e2e/mail.spec.ts` while delivering the calm centered empty state with keyboard hints.
- **Alternative:** Put hints inside `.empty` and relax e2e assertions. Rejected to keep existing contracts intact.
- **How to change:** Edit `.empty-wrap` / `.empty` in `packages/services/webmail/ui/list.tsx` and `ui/styles.css`.

## D6: Shared alpha-composited WCAG AA Playwright contrast helper

- **Decision:** Add `assertWcagContrast(page, name, minRatio = 4.5)` to both `packages/services/webmail/e2e/support.ts` and `packages/services/admin-ui/e2e/support.ts`, flushing active CSS animations before walking ancestor backgrounds and opacities to verify every visible non-disabled text node in light and dark modes.
- **Why:** Catches contrast regressions across translucent surfaces (`--accent-soft`, `--sel`, tinted badges, opacity-dimmed text) automatically in CI.
- **Alternative:** Static token checks only. Rejected because static checks miss real alpha compositing and hover/active surface pairings in the DOM.
- **How to change:** Edit `assertWcagContrast` in either package's `e2e/support.ts`.
