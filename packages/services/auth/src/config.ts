import { type Infer, type Shape, schema } from '@haraka/config/schema'

/** `auth.ini`. Durations are milliseconds once validated. */
export const authConfigShape = {
  main: {
    /**
     * Advertisement order. CRAM-MD5 also needs `cram_md5` (06 M16: off by default); EXTERNAL (verified TLS client
     * certificates) is offered only on connections that have one.
     */
    mechanisms: 'list=SCRAM-SHA-256-PLUS SCRAM-SHA-256 PLAIN LOGIN OAUTHBEARER XOAUTH2',
    /** Seals TOTP secrets in the directory (AES-256-GCM, key derived from this). Keep it: sealed secrets need it. */
    secret_key: 'secret?',
    /** Keep CRAM-MD5 contexts (password-equivalent for CRAM-MD5) when passwords are set. */
    cram_md5: 'bool=false',
    /** 06 M16: PLAIN, LOGIN, IMAP LOGIN and POP3 PASS only after TLS. */
    plaintext_without_tls: 'bool=false',
    /** An account with TOTP enrolled uses app passwords for IMAP/SMTP/POP3. */
    totp_blocks_passwords: 'bool=true',
    /**
     * A SASL PLAIN authzid may name another user on IMAP, POP3 and ManageSieve: operators any user, a tenant-admin
     * its tenant's users (mailbox migration with imapsync). Never SMTP.
     */
    impersonation: 'bool=false',
    /** Keys SCRAM decoy salts for unknown users; generated and kept in the KV store when unset. */
    server_secret: 'secret?',
    scram_iterations: { type: 'int', default: 16384, min: 4096 },
    /** log2 of scrypt's N for new password hashes. */
    scrypt_cost: { type: 'int', default: 15, min: 10, max: 20 },
    /** RFC 5233 subaddress separators. */
    separators: 'string=+',
  },
  directory: {
    backend: 'enum:sqlite|postgres|ldap=sqlite',
    /** SQLite file; a relative path is relative to the working directory. */
    path: 'path=data/directory.sqlite',
    /** Postgres connection string. */
    url: 'secret?',
    schema: 'string=haraka_directory',
  },
  /** `backend = ldap`: read-only, users and groups from LDAP; mail domains listed here. */
  ldap: {
    url: 'url?',
    start_tls: 'bool=false',
    /** PEM CA bundle for ldaps/StartTLS; unset = the system CAs. */
    ca: 'path?',
    bind_dn: 'string?',
    bind_password: 'secret?',
    base_dn: 'string?',
    /** `example.com`, or `example.com:postmaster` for a catch-all. */
    domains: 'list=',
    user_filter: 'string?',
    address_filter: 'string?',
    group_filter: 'string?',
    principal_filter: 'string?',
    /** `none` turns the disabled check off. */
    disabled_filter: 'string?',
    email_attributes: 'list=',
    timeout: 'duration=5s',
    cache_ttl: 'duration=60s',
  },
  /** Sessions, TOTP enrolments and ban counters. `auto`: the server's KV service, else the SQL directory's table. */
  kv: {
    backend: 'enum:auto|sql|memory|redis=auto',
    redis_url: 'secret?',
  },
  oidc: {
    /** OAUTHBEARER/XOAUTH2 and Bearer JWTs from this issuer; unset = off. */
    issuer: 'url?',
    /** Required with `issuer`: the `aud` values of tokens meant for this server. */
    audience: 'list=',
    jwks_uri: 'url?',
    username_claim: 'string=email',
    required_scope: 'string?',
  },
  web: {
    cookie_name: 'string=__Host-haraka_session',
    /** A session ends after this long unused, and this long after login in any case. */
    idle: 'duration=8h',
    absolute: 'duration=30d',
    allow_basic: 'bool=true',
    /** Extra origins allowed to send cookie-authenticated writes (the webmail's, if on another origin). */
    origins: 'list=',
    issuer: 'string=Haraka',
    min_password_length: { type: 'int', default: 8, min: 1 },
    /** WebAuthn relying party id (a registrable domain suffix of the web host); unset = the request's host. */
    rp_id: 'host?',
  },
  /** OAuth 2.1 authorization server for Haraka's own resources (the MCP endpoint). */
  oauth: {
    enabled: 'bool=true',
    /** Issuer URL (`https://mail.example.com`); empty = each request's origin. */
    issuer: 'string=',
    access_ttl: 'duration=1h',
    refresh_ttl: 'duration=30d',
    /** RFC 7591 registration (most MCP clients in 2026 still use it). */
    dynamic_registration: 'bool=true',
    /** Client ID metadata documents: an https client_id is fetched from the web. */
    client_metadata_documents: 'bool=true',
  },
  /** First start with an empty directory: create this operator. */
  bootstrap: {
    operator: 'email?',
    password: 'secret?',
    /** JSON `{ domains: [...], accounts: [{ login, password, aliases?, roles? }] }`, imported into an empty directory. */
    accounts: 'path?',
  },
} as const satisfies Shape

export type AuthConfig = Infer<typeof authConfigShape>
export const authConfigSchema = schema(authConfigShape)
