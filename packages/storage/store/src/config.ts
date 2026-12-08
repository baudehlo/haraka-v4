import type { Infer, Shape } from '@haraka/config/schema'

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
    /**
     * False: the mail store syncs nothing (store-sqlite `synchronous = OFF`, blob-fs and blob-pack without fsync).
     * A process crash loses nothing; a power loss or kernel crash can lose recently stored mail.
     */
    fsync: 'bool=true',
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
  /** docs/s0-share/DESIGN.md "Config". */
  sharing: {
    /** False: every protocol sees only the actor's own account, as before sharing. */
    enabled: 'bool=true',
    /** How long a session trusts the group memberships it read (SH8). */
    membership_ttl: 'duration=60s',
    /** Entries per object ACL (jmap-mail-sharing §3.5). */
    max_grants: 'int=100',
    /** Users may grant `anyone` (admins always may, SH6). */
    users_may_share_with_anyone: 'bool=false',
    /** `tenant`: a new account's calendar template gives `anyone` free/busy (SH13). */
    freebusy: 'enum:tenant|none=tenant',
    /** The read-only company address book (SH34). */
    directory_book: 'bool=true',
  },
  defaults: {
    /** Created with each new account; Sent, Drafts, Trash, Junk and Archive get their RFC 6154 special use. */
    mailboxes: 'list=INBOX,Sent,Drafts,Trash,Junk,Archive',
  },
} as const satisfies Shape

export type StoreConfig = Infer<typeof storeConfigShape>
