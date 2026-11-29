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
    /** Tombstones older than this are trimmed; QRESYNC clients older than that resync fully. */
    tombstone_ttl: 'duration=90d',
    max_message_size: 'bytes=50MB',
  },
  processes: {
    /** store-sqlite only. One process measured ≥4,000 msg/s; the second spreads accounts (decided B7). */
    count: 'int=2',
    sharding: 'enum:account-hash=account-hash',
    socket_dir: 'path?',
  },
  limits: {
    page_size: 'int=500',
    /** 05 §8.3: no store call holds the loop longer than this. */
    step_budget: 'duration=5ms',
    group_commit_window: 'duration=2ms',
  },
  defaults: {
    mailboxes: 'list=INBOX,Sent,Drafts,Trash,Junk,Archive',
  },
} as const satisfies Shape

export type StoreConfig = Infer<typeof storeConfigShape>
