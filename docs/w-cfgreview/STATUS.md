# w-cfgreview STATUS

Copilot's review of haraka/haraka-config#104 (the upstream port of `@haraka/settings`), applied here where the same
code has the same bug. Each fix has a test that failed first.

## Done

- **JSON Schema export** (`compile.ts`): the `bytes` pattern matches `64KB` without the regex `i` flag; an optional
  enum lists `null`; a section with a required field is required in its parent.
- **Validation** (`compile.ts`, `resolve.ts`): a field named like an `Object.prototype` member (`toString`) reads
  only an own key, so its default and its `default` source apply.
- **Loader** (`loader.ts`): a restart field in a dotted section (`[foo.com]`) is restored in place; a file that
  exists but cannot be read (EISDIR, EACCES) and a yaml alias cycle are `CONFIG_PARSE`, so a reload keeps the old
  snapshot; an env override replaces a file value before its `${…}` ref is resolved; the snapshot object is frozen;
  a throwing subscriber is logged and no longer poisons the reload queue or escapes a watcher reload as an
  unhandled rejection; a load finishing after `close()` arms no watch; `${file:}` watches follow the refs of each
  held config's last good build, so a moved ref is watched (also when the value is unchanged) and an unused
  directory is closed.
- **Types**: list values are `readonly` arrays (they were frozen); `load()` takes any Standard Schema.

## Not changed

- `defaultsDir` is not watched (documented): it is the plugin package's own config, which changes on upgrade and
  needs a restart. No caller in this repo passes it.
- `snapshot.sources` is a `Map`; freezing the snapshot does not stop `sources.set()`.
- A Standard Schema whose `validate` throws still rejects the reload queue for that handle (not raised by the review).
