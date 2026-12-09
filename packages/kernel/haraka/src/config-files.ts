/**
 * Every config file v4 reads, and where its keys are defined: the shapes (`@haraka/config/schema`) whose JSDoc
 * comments are the descriptions (the config reference, tools/docs-gen), or what a schema-less read takes. `config
 * check` validates each file against its shapes, and boot warns of keys none of them defines. test/docs-gen.test.ts
 * checks this list against the reads in the source and the fields of each shape.
 */

/**
 * The export `name` of `module`: a shape (or compiled schema); `at` mounts it under a section, where `<…>` stands for
 * any name. `schema` is the export the server loads the file with, when that is not the shape compiled as is.
 */
export interface ShapeRef {
  readonly module: string
  readonly name: string
  readonly at?: string
  readonly schema?: string
}

/** `[section, key]`; `<…>` in either stands for any name. */
export type KeyPattern = readonly [section: string, key: string]

/** A read without a config DSL shape: a raw read, or a schema of its own. `keys`: the keys it takes in a file with shapes. */
export interface OtherRead {
  readonly source: string
  readonly about: string
  readonly keys?: readonly KeyPattern[]
}

/**
 * `always`: read at every start. `services`: the `config/services` names that read it. A plugin reads the file of its
 * definition's `config`.
 */
export interface ConfigFile {
  readonly file: string
  readonly always?: true
  readonly services?: readonly string[]
  readonly shapes?: readonly ShapeRef[]
  readonly other?: readonly OtherRead[]
}

const HARAKA = 'packages/kernel/haraka/src/config.ts'
const SUITE = 'packages/kernel/suite/src'
const MAILAUTH_SHAPES: readonly ShapeRef[] = [
  { module: '@haraka/mailauth', name: 'authConfigShape' },
  { module: '@haraka/mailauth', name: 'skipShape', at: 'skip' },
]
const mailauthCheck = (file: string): ConfigFile => ({ file, shapes: MAILAUTH_SHAPES })
const bundled = (file: string, source: string): ConfigFile => ({
  file,
  other: [{ source, about: "v3's keys and defaults, through the plugin's own schema: see the package README." }],
})

export const CONFIG_FILES: readonly ConfigFile[] = [
  {
    file: 'smtp.ini',
    always: true,
    shapes: [
      { module: 'haraka/config', name: 'smtpShape' },
      { module: 'haraka/config', name: 'listenerShape', at: 'listener:<name>' },
    ],
    other: [
      {
        source: HARAKA,
        about:
          "v3's `[main] listen`, `port`, `listen_host`, `smtps_port`, `inactivity_timeout` and `force_shutdown_timeout`, read for the keys above when they are unset (v3-to-v4.md, Config mapping).",
        keys: ['listen', 'port', 'listen_host', 'smtps_port', 'inactivity_timeout', 'force_shutdown_timeout'].map(
          (key) => ['main', key] as const,
        ),
      },
    ],
  },
  { file: 'connection.ini', always: true, shapes: [{ module: 'haraka/config', name: 'connectionShape' }] },
  {
    file: 'tls.ini',
    always: true,
    shapes: [
      { module: 'haraka/config', name: 'tlsShape', schema: 'tlsSchema' },
      { module: '@haraka/outbound', name: 'v3TlsIniShape' },
    ],
    other: [
      {
        source: 'packages/services/onboard/src/service.ts',
        about: '`[main] cert`, the certificate an MX host presents when ACME has none for it.',
      },
    ],
  },
  { file: 'http.ini', always: true, shapes: [{ module: 'haraka/config', name: 'httpShape' }] },
  {
    file: 'queue.ini',
    always: true,
    shapes: [{ module: 'haraka/config', name: 'queueShape' }],
    other: [
      {
        source: 'packages/services/suppression/src/service.ts',
        about: '`[main] store` and `[postgres] url`, the defaults of suppression.ini `store = auto`.',
      },
    ],
  },
  { file: 'log.ini', always: true, shapes: [{ module: 'haraka/config', name: 'logShape', schema: 'logSchema' }] },
  {
    file: 'me',
    always: true,
    other: [{ source: HARAKA, about: "One line: the server's host name. Default: the OS host name." }],
  },
  {
    file: 'services',
    always: true,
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
    always: true,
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
    always: true,
    other: [
      { source: HARAKA, about: 'v3: one line, seconds. Read as smtp.ini `[main] plugin_timeout` when that is unset.' },
    ],
  },
  {
    file: 'xclient.hosts',
    always: true,
    other: [
      {
        source: 'packages/kernel/haraka/src/create-server.ts',
        about: 'v3: one address or CIDR per line allowed to send XCLIENT, added to smtp.ini `[xclient] hosts`.',
      },
    ],
  },
  {
    file: '<service>.ini',
    shapes: [{ module: 'haraka/config', name: 'serviceListenerShape', at: 'listener:<name>' }],
  },
  {
    file: 'outbound.ini',
    services: ['outbound'],
    shapes: [{ module: '@haraka/outbound', name: 'outboundConfigShape', schema: 'outboundConfigSchema' }],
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
    services: ['outbound', '@haraka/onboard/dkim', 'deliver'],
    shapes: [{ module: '@haraka/outbound', name: 'dkimSignConfigShape' }],
  },
  {
    file: 'deliver.ini',
    services: ['deliver'],
    shapes: [{ module: 'haraka-suite/config', name: 'deliverSchema' }],
    other: [
      {
        source: 'packages/kernel/haraka/src/create-server.ts',
        about: '`[srs] secret`: SRS rewrites the senders of forwarded mail with it; unset: no SRS.',
        keys: [['srs', 'secret']],
      },
    ],
  },
  {
    file: 'store.ini',
    services: ['store', '@haraka/dav', '@haraka/jmap'],
    shapes: [
      { module: 'haraka-suite/config', name: 'storeShape' },
      { module: '@haraka/store', name: 'storeConfigShape' },
      { module: '@haraka/blob-pack', name: 'packConfigShape', at: 'pack' },
    ],
    other: [
      {
        source: `${SUITE}/store-service.ts`,
        about: '`[<driver>]`: the options of a store driver a plugin registers, by its name.',
        keys: [['<driver>', '<key>']],
      },
    ],
  },
  { file: 'lists.ini', services: ['lists'], shapes: [{ module: 'haraka-suite/config', name: 'listsSchema' }] },
  {
    file: 'retention.ini',
    services: ['store'],
    shapes: [{ module: '@haraka/retention', name: 'retentionConfigShape' }],
  },
  {
    file: 'bulk-events.ini',
    services: ['bulk-events'],
    shapes: [{ module: '@haraka/bulk-events', name: 'bulkEventsShape' }],
  },
  {
    file: 'bulk-inject.ini',
    services: ['bulk-inject'],
    shapes: [{ module: '@haraka/bulk-inject', name: 'bulkInjectSchema' }],
    other: [
      {
        source: `${SUITE}/bulk-inject-service.ts`,
        about:
          '`[token:<name>]`: one API token each, with `secret_sha256`, `tenant`, `domains`, `pools`, `rate`; read on each request.',
        keys: ['secret_sha256', 'tenant', 'domains', 'pools', 'rate'].map((key) => ['token:<name>', key] as const),
      },
    ],
  },
  {
    file: 'imap.ini',
    services: ['@haraka/imap', 'deliver'],
    shapes: [{ module: '@haraka/imap', name: 'imapConfigShape' }],
  },
  { file: 'pop3.ini', services: ['@haraka/pop3'], shapes: [{ module: '@haraka/pop3', name: 'pop3ConfigShape' }] },
  { file: 'jmap.ini', services: ['@haraka/jmap'], shapes: [{ module: '@haraka/jmap', name: 'jmapConfigShape' }] },
  {
    file: 'managesieve.ini',
    services: ['@haraka/managesieve'],
    shapes: [{ module: '@haraka/managesieve', name: 'managesieveConfigShape' }],
  },
  { file: 'mcp.ini', services: ['@haraka/mcp'], shapes: [{ module: '@haraka/mcp', name: 'mcpConfigShape' }] },
  { file: 'dav.ini', services: ['@haraka/dav', 'store'], shapes: [{ module: '@haraka/dav', name: 'davConfigShape' }] },
  {
    file: 'auth.ini',
    services: ['@haraka/auth', '@haraka/onboard'],
    shapes: [{ module: '@haraka/auth', name: 'authConfigShape' }],
  },
  { file: 'ban.ini', services: ['@haraka/auth'], shapes: [{ module: '@haraka/ban', name: 'banConfigShape' }] },
  {
    file: 'admin.ini',
    services: ['@haraka/admin-ui'],
    shapes: [{ module: '@haraka/admin-ui', name: 'adminConfigShape' }],
  },
  {
    file: 'webmail.ini',
    services: ['@haraka/webmail'],
    shapes: [{ module: '@haraka/webmail', name: 'webmailConfigShape' }],
  },
  {
    file: 'autoconfig.ini',
    services: ['@haraka/autoconfig'],
    shapes: [{ module: '@haraka/autoconfig', name: 'autoconfigConfigShape' }],
  },
  {
    file: 'onboard.ini',
    services: ['@haraka/onboard', '@haraka/onboard/dkim'],
    shapes: [{ module: '@haraka/onboard', name: 'onboardConfigShape' }],
  },
  { file: 'otel.ini', services: ['@haraka/otel'], shapes: [{ module: '@haraka/otel', name: 'otelConfigShape' }] },
  {
    file: 'suppression.ini',
    services: ['suppression'],
    shapes: [{ module: '@haraka/suppression', name: 'suppressionShape' }],
  },
  mailauthCheck('spf.ini'),
  mailauthCheck('dkim.ini'),
  mailauthCheck('dmarc.ini'),
  {
    file: 'arc.ini',
    services: ['deliver'],
    shapes: [...MAILAUTH_SHAPES, { module: '@haraka/mailauth', name: 'arcSealShape', at: 'seal' }],
  },
  {
    file: 'auth_results.ini',
    shapes: [
      { module: '@haraka/mailauth', name: 'authResultsConfigShape' },
      { module: '@haraka/mailauth', name: 'skipShape', at: 'skip' },
    ],
  },
  { file: 'junk.ini', shapes: [{ module: '@haraka/mailauth', name: 'junkConfigShape' }] },
  { file: 'rspamd.ini', shapes: [{ module: '@haraka/rspamd', name: 'rspamdConfigShape' }] },
  { file: 'clamav.ini', shapes: [{ module: '@haraka/clamav', name: 'clamavConfigShape' }] },
  {
    file: 'external.ini',
    shapes: [
      { module: '@haraka/external', name: 'milterSection', at: 'milter.<name>' },
      { module: '@haraka/external', name: 'policySection', at: 'policy.<name>' },
      { module: '@haraka/external', name: 'mtaHooksShape', at: 'mtahooks.<label>' },
    ],
    other: [
      {
        source: 'plugins/external/src/config.ts',
        about:
          '`grant[]` in an `[mtahooks.<label>]` section: one property grant per line, `/path [values=a|b] [max=N] [relax]`.',
        keys: [['mtahooks.<label>', 'grant']],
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
