# @haraka/settings

The config system of Haraka v4: a typed field DSL, validated immutable snapshots, env and secret references, hot
reload and JSON Schema export. Every process that reads config files uses it; services and plugins declare their file's
shape with `schema()`.

## What it does

- Compiles a shape (`{ port: 'int=25', mode: 'enum:a|b', key: 'secret?' }`) into a `ConfigSchema`: coerces ini
  strings, applies defaults, enforces bounds, freezes the value and lists `secret` paths for redaction.
- Field types: `string`, `int`, `number`, `bool`, `duration` (`250ms`, `30s`, `5m`, `2h`, `90d` or seconds → ms),
  `bytes` (`64KB`, `25MB`, `1GiB` → bytes), `secret`, `ip`, `cidr`, `host`, `email` (one RFC 5321
  mailbox, as `@haraka/email-address` parses it), `url`, `path`, `list`,
  `list<type>`, `enum:a|b`. `type=default` sets a default; `type?` makes the field optional (null).
- Reads ini (the haraka-config dialect, including `key[] =` appends, `\` continuations and `[policy]`
  `finding=value` rules), JSON, YAML, line lists, single values and binary files.
- Resolves `${env:NAME}`, `${env:NAME:-fallback}` and `${file:/path}` references; an unresolvable reference fails
  validation (`CONFIG_REF_UNRESOLVED`).
- Applies precedence env > file > schema default. The derived env name is `HARAKA_<FILE>__<SECTION>__<KEY>`
  (`smtp.ini [main] max_bytes` → `HARAKA_SMTP__MAIN__MAX_BYTES`); a field's `env` option replaces it. An env value
  replaces the file value before its reference is resolved, and is never itself a reference.
- Merges a plugin's own defaults file under the install's file, key by key. That file is re-read on each reload but
  not watched.
- Watches the config directory and every `${file:}` target's directory; any event re-reads the held files of that
  directory after a debounce, and a stat poll (default every 10 s) catches dropped events.
- Reloads to one of `swapped`, `unchanged`, `kept-old` (the new file is invalid; the old snapshot stays live) or
  `restart-required` (only `restart: true` fields changed). A subscriber that throws is logged and does not stop the
  others or later reloads.
- Library mode: plain objects per file name instead of a directory; env overrides only when enabled.

## Public API

- `schema(shape)` → `ConfigSchema<Infer<shape>>`, a Standard Schema with `toJSONSchema()`.
- `preprocess(schema, map)`: the schema validating `map(input)`, to read a v3 key under its v4 name; `v3True(value)`:
  haraka-config's truth test for v3 boolean keys.
- `createConfigLoader(source, log, seams?)` → `ConfigLoader` (`load`, `raw`, `reload`, `close`; `load` takes any
  Standard Schema, and a schema without a `shape` has no restart fields); `fsWatchDir` is the
  default `WatchDir` seam. `log` is a `ConfigLogger` (`child`, `info`, `warn`, `error`); core's `Logger` is one.
- `parseIni`, `parseList`, `envName`.
- `ConfigError` (codes `CONFIG_NOT_FOUND`, `CONFIG_PARSE`, `CONFIG_INVALID`, `CONFIG_REF_UNRESOLVED`,
  `CONFIG_SCHEMA`; also `temporary` (false) and `issues`), which `instanceof HarakaError` accepts, and the types `Shape`, `Infer`, `ConfigSnapshot`, `ConfigHandle`, `ReloadResult`,
  `ConfigSourceSpec`, `LibraryConfig`, `JsonSchema`.

## Configuration

None of its own. A missing file means schema defaults unless `load(..., { optional: false })`; a file that exists
but cannot be read, or holds a yaml alias cycle, is `CONFIG_PARSE`, and a reload keeps the old snapshot.

## Standards

- Standard Schema v1 (the `~standard` interface).
- JSON Schema 2020-12 subset for `toJSONSchema()`, with `x-haraka-env` and `x-haraka-restart`.

## Depends on / used by

- Depends on: no workspace package; `@standard-schema/spec` (types only), `yaml`, `@haraka/email-address` (the
  `email` field).
- Used by: `haraka`, `admin-ui`, `auth`, `autoconfig`, `ban`, `blob-pack`, `bundle`, `clamav`, `dav`, `external`,
  `imap`, `jmap`, `mailauth`, `managesieve`, `onboard`, `outbound`, `pop3`, `rspamd`, `store`, `webmail`.

## Tests

```sh
node --test 'packages/kernel/settings/test/**/*.test.ts'
```

On the 100% coverage list.

## Limits and gaps

- `raw()` reads are schema-less. v3 plugins read their files through the real `haraka-config` package
  (`@haraka/legacy`), so schemas and env overrides do not apply to them.

Design notes: [docs/wp0/README.md](../../../docs/wp0/README.md), [docs/t1-kernel/STATUS.md](../../../docs/t1-kernel/STATUS.md).
