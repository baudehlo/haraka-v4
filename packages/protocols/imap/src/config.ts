import type { Infer, Shape } from '@haraka/config/schema'

/** `imap.ini` (08 §3, §7). Listener sections are `[listener:<name>]` in the daemon; library mode passes an array. */
export const imapConfigShape = {
  main: {
    /** Advertise IMAP4rev2 next to IMAP4rev1. */
    rev2: 'bool=true',
    /** LOGINDISABLED until TLS (06 M16). */
    login_requires_tls: 'bool=true',
    /** The text of the `* OK` greeting. */
    greeting: 'string=Haraka IMAP ready',
    /** RFC 9698 JMAPACCESS: the JMAP session URL (`https://mail.example.com/.well-known/jmap`); unset hides it. */
    jmap_url: 'string?',
    /** RFC 6785 §3.1 IMAPSIEVE capability URL (`sieve://host[:port]`); unset defaults to `sieve://<hostname>`. */
    sieve_url: 'string?',
  },
  listener: {
    /** STARTTLS listener, `[address]:port`; a bracketed comma-separated list binds each address. */
    imap: 'string=[::]:143',
    /** Implicit TLS listener (RFC 8314). */
    imaps: 'string=[::]:993',
  },
  /** RFC 2342 prefixes of other users' and shared accounts (docs/reference/sharing.md). */
  namespace: {
    /** Prefix of other users' mailboxes. */
    other: 'string=Other Users',
    /** Prefix of shared mailboxes. */
    shared: 'string=Shared Folders',
  },
  limits: {
    /** Longest command line. Not read yet: the built-in default applies. */
    max_line: 'bytes=64KB',
    /** Largest non-synchronizing literal (LITERAL-). Not read yet: the built-in default applies. */
    max_non_sync_literal: 'bytes=4096',
    /** Largest message APPEND takes (the APPENDLIMIT capability). */
    append_limit: 'bytes=50MB',
    /** Literals per command. Not read yet: the built-in default applies. */
    max_literals: 'int=64',
    /** Parenthesis nesting depth of a command. Not read yet: the built-in default applies. */
    max_nesting: 'int=32',
    /** Ranges in one sequence set. Not read yet: the built-in default applies. */
    max_sequence_ranges: 'int=10000',
    /** Keys in one SEARCH. Not read yet: the built-in default applies. */
    max_search_keys: 'int=1000',
    /** Open sessions per account. */
    sessions_per_account: 'int=50',
    /** Open sessions per client address. */
    sessions_per_ip: 'int=20',
    /** Work one command does before it yields to other sessions. Not read yet: the built-in default applies. */
    step_budget: 'duration=5ms',
    /** Literals larger than this are streamed instead of buffered. Not read yet: the built-in default applies. */
    stream_threshold: 'bytes=256KB',
  },
  timeouts: {
    /** A session not authenticated within this is closed. */
    pre_auth: 'duration=60s',
    /** RFC 9051 §5.4: at least 30 minutes. */
    auth_idle: 'duration=30m',
    /** Idle time before an authenticated session is closed. Not read yet: `auth_idle` applies. */
    idle: 'duration=30m',
  },
  extensions: {
    /** COMPRESS=DEFLATE is on by default (08 §11.6). */
    compress: 'bool=true',
    /** CONDSTORE (RFC 7162). */
    condstore: 'bool=true',
    /** QRESYNC (RFC 7162). */
    qresync: 'bool=true',
    /** SORT (RFC 5256). */
    sort: 'bool=true',
    /** THREAD (RFC 5256). */
    thread: 'bool=true',
    /** ACL (RFC 4314). */
    acl: 'bool=true',
    /** METADATA (RFC 5464). */
    metadata: 'bool=true',
    /** NOTIFY (RFC 5465). */
    notify: 'bool=true',
    /** CATENATE (RFC 4469). */
    catenate: 'bool=true',
    /** Off by default: URLAUTH only serves BURL, which Haraka does not implement; less to attack. */
    urlauth: 'bool=false',
    /** MULTISEARCH (RFC 7377). */
    multisearch: 'bool=true',
    /** UIDONLY (RFC 9586). */
    uidonly: 'bool=false',
    /** UIDBATCHES. */
    uidbatches: 'bool=true',
    /** Capabilities never advertised. */
    disabled: 'list=',
  },
} as const satisfies Shape

export type ImapConfig = Infer<typeof imapConfigShape>
