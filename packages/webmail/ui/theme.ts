export type Theme = 'system' | 'light' | 'dark'

/** The theme is a display preference, so it may live in localStorage; nothing secret is ever stored there. */
const KEY = 'webmail.theme'

export function getTheme(): Theme {
  const t = localStorage.getItem(KEY)
  return t === 'light' || t === 'dark' ? t : 'system'
}

export function applyTheme(theme = getTheme()): void {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
}

export function setTheme(theme: Theme): void {
  if (theme === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, theme)
  applyTheme(theme)
}

/** Whether new messages start in rich text; the compose window's toggle remembers the last choice. */
const COMPOSE_KEY = 'webmail.compose'

export function composeMode(): 'rich' | 'plain' {
  return localStorage.getItem(COMPOSE_KEY) === 'rich' ? 'rich' : 'plain'
}

export function setComposeMode(mode: 'rich' | 'plain'): void {
  localStorage.setItem(COMPOSE_KEY, mode)
}

/** Whether the sidebar is hidden (the rail's toggle); kept only once the user hides it. */
const SIDEBAR_KEY = 'webmail.sidebar'

export function sidebarHidden(): boolean {
  return localStorage.getItem(SIDEBAR_KEY) === 'hidden'
}

export function setSidebarHidden(hidden: boolean): void {
  if (hidden) localStorage.setItem(SIDEBAR_KEY, 'hidden')
  else localStorage.removeItem(SIDEBAR_KEY)
}

/** The reading pane beside the list; off by default, so a conversation opens in place of the list. */
const PANE_KEY = 'webmail.pane'

export function readingPane(): boolean {
  return localStorage.getItem(PANE_KEY) === 'right'
}

export function setReadingPane(on: boolean): void {
  if (on) localStorage.setItem(PANE_KEY, 'right')
  else localStorage.removeItem(PANE_KEY)
}
