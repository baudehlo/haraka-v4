import { StoreError } from '@haraka/store'
import { type Db, row, transaction } from './sql.ts'

/**
 * The schema, by version. A released version's DDL is frozen: an upgrade appends a migration, and the upgrade kit
 * builds a store from every frozen version (`test/fixtures/schema-v<n>.sql`, 07 §4.4: never strand a store). Tables
 * live in the driver's schema (`search_path`); `aid` is the internal account key.
 */
export const SCHEMA_V1 = `
CREATE TABLE accounts (
  aid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text COLLATE "C" NOT NULL UNIQUE,
  modseq bigint NOT NULL DEFAULT 0,
  uid_validity bigint NOT NULL DEFAULT 0,
  trimmed_below bigint NOT NULL DEFAULT 1,
  next_mailbox bigint NOT NULL DEFAULT 1,
  storage bigint NOT NULL DEFAULT 0,
  messages bigint NOT NULL DEFAULT 0
);
CREATE TABLE mailboxes (
  aid bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
  id bigint NOT NULL,
  name text COLLATE "C" NOT NULL,
  special_use text[] NOT NULL,
  uid_validity bigint NOT NULL,
  uid_next bigint NOT NULL,
  highest_modseq bigint NOT NULL,
  modseq bigint NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (aid, id),
  UNIQUE (aid, name)
);
CREATE TABLE messages (
  aid bigint NOT NULL,
  mailbox bigint NOT NULL,
  uid bigint NOT NULL,
  email_id text COLLATE "C" NOT NULL,
  thread_id text COLLATE "C" NOT NULL,
  blob text COLLATE "C" NOT NULL,
  size bigint NOT NULL,
  internal_date double precision NOT NULL,
  save_date double precision,
  sent_date double precision NOT NULL,
  flags text[] NOT NULL,
  flags_lower text[] NOT NULL,
  modseq bigint NOT NULL,
  index jsonb NOT NULL,
  PRIMARY KEY (aid, mailbox, uid),
  FOREIGN KEY (aid, mailbox) REFERENCES mailboxes ON DELETE CASCADE
);
CREATE INDEX messages_modseq ON messages (aid, mailbox, modseq);
CREATE INDEX messages_email ON messages (aid, email_id);
CREATE INDEX messages_blob ON messages (aid, blob);
CREATE TABLE changes (
  aid bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
  modseq bigint NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  type text NOT NULL,
  mailbox bigint,
  entry jsonb NOT NULL,
  PRIMARY KEY (aid, modseq, seq)
);
CREATE INDEX changes_expunge ON changes (aid, mailbox, modseq) WHERE type = 'expunge';
CREATE TABLE subscriptions (
  aid bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name text COLLATE "C" NOT NULL,
  PRIMARY KEY (aid, name)
);
CREATE TABLE acl (
  aid bigint NOT NULL,
  mailbox bigint NOT NULL,
  identifier text COLLATE "C" NOT NULL,
  rights text NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (aid, mailbox, identifier),
  FOREIGN KEY (aid, mailbox) REFERENCES mailboxes ON DELETE CASCADE
);
CREATE TABLE metadata (
  aid bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
  mailbox bigint NOT NULL,
  name text COLLATE "C" NOT NULL,
  value bytea NOT NULL,
  PRIMARY KEY (aid, mailbox, name)
);
`

/** `MIGRATIONS[n]` takes a schema from version n to n + 1; version 0 is an empty schema. */
export const MIGRATIONS: readonly string[] = [SCHEMA_V1]

export const SCHEMA_VERSION = MIGRATIONS.length

/** Mailbox id 0 in `metadata` holds the server entries (RFC 5464 mailbox ""). */
export const SERVER_METADATA = 0

export const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`

/**
 * Creates the schema if needed and applies every missing migration in one transaction. A transaction-scoped advisory
 * lock per schema makes concurrent calls wait for each other; the loser then sees the new version and does nothing.
 */
export async function migrateSchema(
  pool: Db,
  schema: string,
  target = SCHEMA_VERSION,
  signal?: AbortSignal,
): Promise<{ from: number; to: number }> {
  return transaction(
    pool,
    { retries: 3 },
    async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`haraka-store:${schema}`])
      await tx.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)}`)
      await tx.query('CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL)')
      const from = (await row<{ version: number }>(tx, 'SELECT version FROM schema_version'))?.version ?? 0
      if (from > SCHEMA_VERSION)
        throw new StoreError(
          'STORE_SCHEMA',
          `schema ${schema} is at version ${from}, newer than this driver's ${SCHEMA_VERSION}`,
        )
      for (let v = from; v < target; v++) await tx.query(MIGRATIONS[v] as string)
      const to = Math.max(from, target)
      if (from === 0) await tx.query('INSERT INTO schema_version VALUES ($1)', [to])
      else await tx.query('UPDATE schema_version SET version = $1', [to])
      return { from, to }
    },
    signal,
  )
}
