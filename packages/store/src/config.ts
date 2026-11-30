import type { Infer, Shape } from '@haraka/config'

/**
 * `store.ini`: chooses and configures the four drivers (08 §3). Driver-specific options live in each driver's own
 * section (`[sqlite]`, `[postgres]`, `[fs]`, `[s3]`, `[redis]`), validated by the driver's schema.
 */
export const storeConfigShape = {
  main: {
    driver: 'string=sqlite',
    blob: 'string=fs',
    search: 'string=fts5',
    notifier: 'string=in-process',
    max_message_size: 'bytes=50MB',
  },
  processes: {
    /** store-sqlite only. One process measured ≥4,000 msg/s; the second spreads accounts (decided B7). */
    count: 'int=2',
    socket_dir: 'path?',
  },
  limits: {
    /** Rows per driver statement and per STORE page (05 §8.3: short steps). */
    page_size: 'int=500',
    /** store-sqlite: the longest a commit group waits for more calls. */
    group_commit_window: 'duration=2ms',
  },
  defaults: {
    /** Created with each new account; Sent, Drafts, Trash, Junk and Archive get their RFC 6154 special use. */
    mailboxes: 'list=INBOX,Sent,Drafts,Trash,Junk,Archive',
  },
} as const satisfies Shape

export type StoreConfig = Infer<typeof storeConfigShape>
