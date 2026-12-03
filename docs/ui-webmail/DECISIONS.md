# ui-webmail — Decisions

## D1: Dark theme `--bg` updated to `#14171e` and mirrored in `e2e/layout.spec.ts`

- **Decision:** Set the dark theme primary surface `--bg` to `#14171e` (`rgb(20, 23, 30)`) and canvas `--page` to `#0c0e12` per the Shared Haraka v4 Design System, and updated the three hardcoded `rgb(23, 25, 28)` assertions in `packages/services/webmail/e2e/layout.spec.ts`.
- **Why:** Matches the shared dark charcoal-slate palette across Webmail and Admin UI with higher surface/canvas separation and contrast.
- **Alternative:** Keep `#17191c` as `--bg` to avoid touching `layout.spec.ts`. Rejected because it diverges from the shared Haraka v4 design tokens.
- **How to change:** Update `--bg` in `packages/services/webmail/ui/styles.css` and the expected RGB value in `packages/services/webmail/e2e/layout.spec.ts`.

## D2: Preserve Calendar colour picker swatch `#2f6fde` for `Blue`

- **Decision:** Updated brand marks (`favicon.svg`, `icon.svg`, `icon-maskable.svg`), `index.html` theme-color, `manifest.webmanifest`, and CSS `--accent` to `#2563eb`, while keeping `PALETTE[0] = '#2f6fde'` in `ui/calendar-sidebar.tsx`.
- **Why:** `e2e/suite/menus.suite.ts` asserts exact calendar colour input value `#2f6fde` for the `Blue` swatch; keeping the calendar event palette unchanged avoids modifying unrelated calendar e2e contracts.
- **Alternative:** Change `PALETTE[0]` to `#2563eb` and update `menus.suite.ts`.
- **How to change:** Edit `PALETTE` in `packages/services/webmail/ui/calendar-sidebar.tsx` and the expected hex value in `packages/services/webmail/e2e/suite/menus.suite.ts`.

## D3: Zero-shift hover quick-actions on message list rows

- **Decision:** Render quick-action icon buttons (Archive, Delete, Mark read/unread, Flag) inside an absolutely positioned `.row-actions` overlay (`opacity: 0` until `:hover` / `:focus-within`, `tabIndex={-1}` so keyboard navigation remains on `j`/`k`/shortcuts, hidden below `700px` mobile width).
- **Why:** Provides Fastmail-class inline triage on desktop without shifting row text layout or interfering with virtual scroll (`ROW_HEIGHT = 64`) or keyboard focus order.
- **Alternative:** Inline flex buttons that hide/show on hover, which cause horizontal text reflow on the timestamp/subject.
- **How to change:** Edit `.row-actions` in `packages/services/webmail/ui/styles.css` or the block in `packages/services/webmail/ui/list.tsx`.

## D4: Rich-text toolbar active formatting indicators

- **Decision:** Track `document.queryCommandState` for `bold`, `italic`, `underline`, `insertUnorderedList`, and `insertOrderedList` in `ui/rich-editor.tsx`, exposing `aria-pressed` and `.rich-tool.active`.
- **Why:** Gives clear visual and accessible state feedback on the borderless formatting toolbar without changing button labels or editing semantics.
- **Alternative:** Stateless buttons without active highlights.
- **How to change:** Remove `syncActive` and `active` state from `packages/services/webmail/ui/rich-editor.tsx`.

## D5: `light-dark()` tokens and soft-tint `.avatar` contrast palette

- **Decision:** Express light and dark theme tokens with CSS `light-dark()` on `:root` (switched via `color-scheme` on `:root[data-theme="light"|"dark"]`), and style `.avatar` as soft-tint circles with deep saturated ink (`hsl(var(--h) 55% 91%)` / `hsl(var(--h) 65% 27%)` in light, `hsl(var(--h) 45% 23%)` / `hsl(var(--h) 78% 82%)` in dark).
- **Why:** Eliminates duplicated dark-mode custom property blocks in `ui/styles.css` and lifts worst-case avatar contrast from 2.72:1 (white on bright hues) to >=4.6:1 (avg ~7.1:1) across all 360 hues in both themes.
- **Alternative:** Keep separate `@media (prefers-color-scheme: dark)` + `:root[data-theme="dark"]` blocks and darken solid avatar backgrounds. Rejected because solid dark circles look harsh and duplicate every token.
- **How to change:** Edit `:root` tokens and `.avatar` in `packages/services/webmail/ui/styles.css`.
