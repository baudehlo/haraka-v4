# w-suitehint

mail.baudehlo.com's unit ran `packages/kernel/haraka/src/cli.ts` (the MTA's main) for a suite install; boot failed with
`plugin junk_classify not found`.

## Done

- `packages/kernel/haraka/src/suite-names.ts` lists the suite's services, plugins and commands (N47); the suite's
  extension is typed against them. Without the suite a suite plugin in `config/plugins` that nothing else provides
  (an install's own `plugins/<name>` still wins, N27) fails the boot, `config check` and `haraka -o`, and a suite command exits 2, each with `install haraka-suite and run the haraka command (npx haraka),
  not src/cli.ts`; the services error says the same.
- Live instructions run the `haraka` bin: docs/guide (start, systemd `ExecStart`, `haraka auth`), bundle README,
  docs/s-server and docs/s-admin STATUS re-run lines, bench/ec2/haraka-v4/run.sh (`src/bin.ts`, `dist/bin.js`).
- The repo has no systemd unit; the Docker entrypoint and `npm run dev:suite` run haraka-suite's CLI and stay.

## Re-run

```sh
timeout 120 npm run test:file -- packages/kernel/haraka/test/{builtin-plugins,cli,compose}.test.ts
node packages/kernel/haraka/src/cli.ts config check -c examples/suite   # names haraka-suite
npx haraka config check -c examples/suite                               # config OK
```
