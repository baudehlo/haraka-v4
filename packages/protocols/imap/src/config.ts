import type { Infer, Shape } from '@haraka/config/schema'

/** `imap.ini` (08 §3, §7). Listener sections are `[listener:<name>]` in the daemon; library mode passes an array. */
export const imapConfigShape = {
  main: {
    /** Advertise IMAP4rev2 next to IMAP4rev1. */
    rev2: 'bool=true',
    /** LOGINDISABLED until TLS (06 M16). */
    login_requires_tls: 'bool=true',
    greeting: 'string=Haraka IMAP ready',
    /** RFC 9698 JMAPACCESS: the JMAP session URL (`https://mail.example.com/.well-known/jmap`); unset hides it. */
    jmap_url: 'string?',
    /** RFC 6785 §3.1 IMAPSIEVE capability URL (`sieve://host[:port]`); unset defaults to `sieve://<hostname>`. */
    sieve_url: 'string?',
  },
  listener: {
    imap: 'string=[::]:143',
    imaps: 'string=[::]:993',
  },
  /** RFC 2342 prefixes of other users' and shared accounts (docs/s0-share/DESIGN.md SH22). */
  namespace: {
    other: 'string=Other Users',
    shared: 'string=Shared Folders',
  },
  limits: {
    max_line: 'bytes=64KB',
    max_non_sync_literal: 'bytes=4096',
    append_limit: 'bytes=50MB',
    max_literals: 'int=64',
    max_nesting: 'int=32',
    max_sequence_ranges: 'int=10000',
    max_search_keys: 'int=1000',
    sessions_per_account: 'int=50',
    sessions_per_ip: 'int=20',
    step_budget: 'duration=5ms',
    stream_threshold: 'bytes=256KB',
  },
  timeouts: {
    pre_auth: 'duration=60s',
    /** RFC 9051 §5.4: at least 30 minutes. */
    auth_idle: 'duration=30m',
    idle: 'duration=30m',
  },
  extensions: {
    /** COMPRESS=DEFLATE is on by default (08 §11.6). */
    compress: 'bool=true',
    condstore: 'bool=true',
    qresync: 'bool=true',
    sort: 'bool=true',
    thread: 'bool=true',
    acl: 'bool=true',
    metadata: 'bool=true',
    notify: 'bool=true',
    catenate: 'bool=true',
    /** Off by default (decision N16): URLAUTH only serves BURL, which Haraka does not implement; less to attack. */
    urlauth: 'bool=false',
    multisearch: 'bool=true',
    uidonly: 'bool=false',
    uidbatches: 'bool=true',
    disabled: 'list=',
  },
} as const satisfies Shape

export type ImapConfig = Infer<typeof imapConfigShape>
