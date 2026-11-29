/** Keyboard shortcuts, after Fastmail and Gmail. `?` shows this table in the app. */
export type Command =
  | 'next'
  | 'prev'
  | 'open'
  | 'back'
  | 'reply'
  | 'replyAll'
  | 'forward'
  | 'archive'
  | 'delete'
  | 'flag'
  | 'markRead'
  | 'markUnread'
  | 'spam'
  | 'search'
  | 'compose'
  | 'help'
  | 'select'
  | 'selectAll'
  | 'move'
  | 'undo'
  | 'send'
  | 'goInbox'
  | 'goDrafts'
  | 'goSent'
  | 'goArchive'
  | 'goTrash'

export interface KeyInput {
  readonly key: string
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
  readonly altKey?: boolean
  /** The focused element is a text field or contenteditable. */
  readonly inField?: boolean
}

export const SHORTCUTS: readonly (readonly [keys: string, command: Command, label: string])[] = [
  ['j', 'next', 'Next conversation'],
  ['k', 'prev', 'Previous conversation'],
  ['o / Enter', 'open', 'Open conversation'],
  ['u / Esc', 'back', 'Back to the list'],
  ['r', 'reply', 'Reply'],
  ['a', 'replyAll', 'Reply all'],
  ['f', 'forward', 'Forward'],
  ['e', 'archive', 'Archive'],
  ['#', 'delete', 'Delete'],
  ['s', 'flag', 'Flag or unflag'],
  ['Shift+I', 'markRead', 'Mark read'],
  ['Shift+U', 'markUnread', 'Mark unread'],
  ['!', 'spam', 'Report spam'],
  ['x', 'select', 'Select conversation'],
  ['* a', 'selectAll', 'Select all'],
  ['m', 'move', 'Move to folder'],
  ['z', 'undo', 'Undo'],
  ['/', 'search', 'Search'],
  ['c', 'compose', 'Compose'],
  ['Ctrl+Enter', 'send', 'Send (in compose)'],
  ['g i / g d / g s / g a / g t', 'goInbox', 'Go to Inbox, Drafts, Sent, Archive, Trash'],
  ['?', 'help', 'Show shortcuts'],
]

const SINGLE: Readonly<Record<string, Command>> = {
  j: 'next',
  ArrowDown: 'next',
  k: 'prev',
  ArrowUp: 'prev',
  o: 'open',
  Enter: 'open',
  u: 'back',
  Escape: 'back',
  r: 'reply',
  a: 'replyAll',
  f: 'forward',
  e: 'archive',
  y: 'archive',
  '#': 'delete',
  Delete: 'delete',
  s: 'flag',
  I: 'markRead',
  U: 'markUnread',
  '!': 'spam',
  x: 'select',
  m: 'move',
  z: 'undo',
  '/': 'search',
  c: 'compose',
  '?': 'help',
}

const AFTER_G: Readonly<Record<string, Command>> = {
  i: 'goInbox',
  d: 'goDrafts',
  s: 'goSent',
  a: 'goArchive',
  t: 'goTrash',
}

/** Turns key presses into commands; holds the `g` and `*` prefixes for one following key. */
export class KeyMap {
  #prefix: string | null = null

  command(ev: KeyInput): Command | null {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') return 'send'
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return null
    if (ev.inField) return ev.key === 'Escape' ? 'back' : null
    const prefix = this.#prefix
    this.#prefix = null
    if (prefix === 'g') return AFTER_G[ev.key] ?? null
    if (prefix === '*') return ev.key === 'a' ? 'selectAll' : null
    if (ev.key === 'g' || ev.key === '*') {
      this.#prefix = ev.key
      return null
    }
    return SINGLE[ev.key] ?? null
  }
}
