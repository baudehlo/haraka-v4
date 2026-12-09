/**
 * Every config file v4 reads, and where its keys are defined: the shapes (`@haraka/config/schema`) whose JSDoc
 * comments are the descriptions, or what a schema-less read takes. test/docs-gen.test.ts checks this list against the
 * reads in the source and the fields of each shape.
 */

/** An exported shape (or compiled schema) in `source`; `at` mounts it under a section. */
export interface ShapeRef {
  readonly source: string
  readonly name: string
  readonly at?: string
}

/** A read without a config DSL shape: a raw read, or a schema of its own. */
export interface OtherRead {
  readonly source: string
  readonly about: string
}

export interface ConfigFile {
  readonly file: string
  readonly shapes?: readonly ShapeRef[]
  readonly other?: readonly OtherRead[]
}

const HARAKA = 'packages/kernel/haraka/src/config.ts'
const SUITE = 'packages/kernel/suite/src'
const MAILAUTH_CHECKS = 'plugins/mailauth/src/checks.ts'
const MAILAUTH_SHAPES: readonly ShapeRef[] = [
  { source: MAILAUTH_CHECKS, name: 'authConfigShape' },
  { source: MAILAUTH_CHECKS, name: 'skipShape', at: 'skip' },
]
const mailauthCheck = (file: string): ConfigFile => ({ file, shapes: MAILAUTH_SHAPES })
const bundled = (file: string, source: string): ConfigFile => ({
  file,
  other: [{ source, about: "v3's keys and defaults, through the plugin's own schema: see the package README." }],
})

export const CONFIG_FILES: readonly ConfigFile[] = [
  {
    file: 'smtp.ini',
    shapes: [
      { source: HARAKA, name: 'smtpShape' },
      { source: HARAKA, name: 'listenerShape', at: 'listener:<name>' },
    ],
    other: [
      {
        source: HARAKA,
        about:
          "v3's `[main] listen`, `inactivity_timeout` and `force_shutdown_timeout`, read for the keys above when they are unset (v3-to-v4.md, Config mapping).",
      },
    ],
  },
  { file: 'connection.ini', shapes: [{ source: HARAKA, name: 'connectionShape' }] },
  {
    file: 'tls.ini',
    shapes: [
      { source: HARAKA, name: 'tlsShape' },
      { source: 'packages/services/outbound/src/config.ts', name: 'v3TlsIniShape' },
    ],
    other: [
      {
        source: 'packages/services/onboard/src/service.ts',
        about: '`[main] cert`, the certificate an MX host presents when ACME has none for it.',
      },
    ],
  },
  { file: 'http.ini', shapes: [{ source: HARAKA, name: 'httpShape' }] },
  {
    file: 'queue.ini',
    shapes: [{ source: HARAKA, name: 'queueShape' }],
    other: [
      {
        source: 'packages/services/suppression/src/service.ts',
        about: '`[main] store` and `[postgres] url`, the defaults of suppression.ini `store = auto`.',
      },
    ],
  },
  { file: 'log.ini', shapes: [{ source: HARAKA, name: 'logShape' }] },
  {
    file: 'me',
    other: [{ source: HARAKA, about: "One line: the server's host name. Default: the OS host name." }],
  },
  {
    file: 'services',
    other: [
      {
        source: HARAKA,
        about:
          'One service per line, started in order. Default: `smtp` and `outbound` (a v3 install). A name is a built-in service or an installed package that exports a service factory.',
      },
    ],
  },
  {
    file: 'plugins',
    other: [
      {
        source: 'packages/kernel/haraka/src/cli.ts',
        about:
          'One plugin per line, in hook order; `[listener:<name>]` lines scope the plugins after them to a listener. Native and v3 plugins mix.',
      },
    ],
  },
  {
    file: 'plugin_timeout',
    other: [
      { source: HARAKA, about: 'v3: one line, seconds. Read as smtp.ini `[main] plugin_timeout` when that is unset.' },
    ],
  },
  {
    file: 'xclient.hosts',
    other: [
      {
        source: 'packages/kernel/haraka/src/create-server.ts',
        about: 'v3: one address or CIDR per line allowed to send XCLIENT, added to smtp.ini `[xclient] hosts`.',
      },
    ],
  },
  {
    file: '<service>.ini',
    shapes: [{ source: HARAKA, name: 'serviceListenerShape', at: 'listener:<name>' }],
  },
  {
    file: 'outbound.ini',
    shapes: [{ source: 'packages/services/outbound/src/config.ts', name: 'outboundConfigShape' }],
  },
  {
    file: 'shaping.yaml',
    other: [
      {
        source: 'packages/services/outbound/src/service.ts',
        about:
          'Traffic shaping per destination: see the `@haraka/outbound` README (`haraka shaping import kumo` writes one).',
      },
    ],
  },
  {
    file: 'shaping.json',
    other: [
      { source: 'packages/services/outbound/src/service.ts', about: 'shaping.yaml as JSON; both load, in this order.' },
    ],
  },
  {
    file: 'bounce_rules.yaml',
    other: [
      {
        source: 'packages/services/outbound/src/service.ts',
        about: 'Operator bounce rules, tried before the shipped packs: see the `@haraka/outbound` README.',
      },
    ],
  },
  {
    file: 'bounce_rules.json',
    other: [{ source: 'packages/services/outbound/src/service.ts', about: 'bounce_rules.yaml as JSON.' }],
  },
  {
    file: 'dkim_sign.ini',
    shapes: [{ source: 'packages/services/outbound/src/dkim/plugin.ts', name: 'dkimSignConfigShape' }],
  },
  {
    file: 'deliver.ini',
    shapes: [{ source: `${SUITE}/deliver-service.ts`, name: 'deliverSchema' }],
    other: [
      {
        source: 'packages/kernel/haraka/src/create-server.ts',
        about: '`[srs] secret`: SRS rewrites the senders of forwarded mail with it; unset: no SRS.',
      },
    ],
  },
  {
    file: 'store.ini',
    shapes: [
      { source: `${SUITE}/store-service.ts`, name: 'storeShape' },
      { source: 'packages/storage/store/src/config.ts', name: 'storeConfigShape' },
      { source: 'packages/storage/blob-pack/src/config.ts', name: 'packConfigShape', at: 'pack' },
    ],
    other: [
      {
        source: `${SUITE}/store-service.ts`,
        about: '`[<driver>]`: the options of a store driver a plugin registers, by its name.',
      },
    ],
  },
  { file: 'lists.ini', shapes: [{ source: `${SUITE}/lists-service.ts`, name: 'listsSchema' }] },
  {
    file: 'retention.ini',
    shapes: [{ source: 'packages/services/retention/src/config.ts', name: 'retentionConfigShape' }],
  },
  { file: 'bulk-events.ini', shapes: [{ source: 'plugins/bulk-events/src/config.ts', name: 'bulkEventsShape' }] },
  {
    file: 'bulk-inject.ini',
    shapes: [{ source: 'plugins/bulk-inject/src/config.ts', name: 'bulkInjectSchema' }],
    other: [
      {
        source: `${SUITE}/bulk-inject-service.ts`,
        about:
          '`[token:<name>]`: one API token each, with `secret_sha256`, `tenant`, `domains`, `pools`, `rate`; read on each request.',
      },
    ],
  },
  { file: 'imap.ini', shapes: [{ source: 'packages/protocols/imap/src/config.ts', name: 'imapConfigShape' }] },
  { file: 'pop3.ini', shapes: [{ source: 'packages/protocols/pop3/src/config.ts', name: 'pop3ConfigShape' }] },
  { file: 'jmap.ini', shapes: [{ source: 'packages/protocols/jmap/src/config.ts', name: 'jmapConfigShape' }] },
  {
    file: 'managesieve.ini',
    shapes: [{ source: 'packages/protocols/managesieve/src/config.ts', name: 'managesieveConfigShape' }],
  },
  { file: 'mcp.ini', shapes: [{ source: 'packages/protocols/mcp/src/config.ts', name: 'mcpConfigShape' }] },
  { file: 'dav.ini', shapes: [{ source: 'packages/protocols/dav/src/config.ts', name: 'davConfigShape' }] },
  { file: 'auth.ini', shapes: [{ source: 'packages/services/auth/src/config.ts', name: 'authConfigShape' }] },
  { file: 'ban.ini', shapes: [{ source: 'plugins/ban/src/config.ts', name: 'banConfigShape' }] },
  { file: 'admin.ini', shapes: [{ source: 'packages/services/admin-ui/src/config.ts', name: 'adminConfigShape' }] },
  { file: 'webmail.ini', shapes: [{ source: 'packages/services/webmail/src/config.ts', name: 'webmailConfigShape' }] },
  {
    file: 'autoconfig.ini',
    shapes: [{ source: 'packages/services/autoconfig/src/config.ts', name: 'autoconfigConfigShape' }],
  },
  { file: 'onboard.ini', shapes: [{ source: 'packages/services/onboard/src/config.ts', name: 'onboardConfigShape' }] },
  { file: 'otel.ini', shapes: [{ source: 'packages/observability/otel/src/service.ts', name: 'otelConfigShape' }] },
  {
    file: 'suppression.ini',
    shapes: [{ source: 'packages/services/suppression/src/service.ts', name: 'suppressionShape' }],
  },
  mailauthCheck('spf.ini'),
  mailauthCheck('dkim.ini'),
  mailauthCheck('dmarc.ini'),
  {
    file: 'arc.ini',
    shapes: [...MAILAUTH_SHAPES, { source: 'plugins/mailauth/src/seal.ts', name: 'arcSealShape', at: 'seal' }],
  },
  {
    file: 'auth_results.ini',
    shapes: [
      { source: 'plugins/mailauth/src/auth-results.ts', name: 'authResultsConfigShape' },
      { source: MAILAUTH_CHECKS, name: 'skipShape', at: 'skip' },
    ],
  },
  { file: 'junk.ini', shapes: [{ source: 'plugins/mailauth/src/junk.ts', name: 'junkConfigShape' }] },
  { file: 'rspamd.ini', shapes: [{ source: 'plugins/rspamd/src/rspamd.ts', name: 'rspamdConfigShape' }] },
  { file: 'clamav.ini', shapes: [{ source: 'plugins/clamav/src/clamav.ts', name: 'clamavConfigShape' }] },
  {
    file: 'external.ini',
    shapes: [
      { source: 'plugins/external/src/config.ts', name: 'milterSection', at: 'milter.<name>' },
      { source: 'plugins/external/src/config.ts', name: 'policySection', at: 'policy.<name>' },
      { source: 'plugins/external/src/config.ts', name: 'mtaHooksShape', at: 'mtahooks.<label>' },
    ],
    other: [
      {
        source: 'plugins/external/src/config.ts',
        about:
          '`grant[]` in an `[mtahooks.<label>]` section: one property grant per line, `/path [values=a|b] [max=N] [relax]`.',
      },
    ],
  },
  bundled('toobusy.maxlag', 'plugins/plugin-bundled/src/toobusy.ts'),
  bundled('smtp_forward.ini', 'plugins/plugin-bundled/src/smtp-forward.ts'),
  bundled('smtp_proxy.ini', 'plugins/plugin-bundled/src/smtp-proxy.ts'),
  bundled('lmtp.ini', 'plugins/plugin-bundled/src/lmtp.ts'),
  bundled('auth_flat_file.ini', 'plugins/plugin-bundled/src/flat-file.ts'),
  bundled('auth_proxy.ini', 'plugins/plugin-bundled/src/auth-proxy.ts'),
  bundled('smtp_bridge.ini', 'plugins/plugin-bundled/src/auth-proxy.ts'),
  bundled('auth_vpopmaild.ini', 'plugins/plugin-bundled/src/vpopmaild.ts'),
]
