# Haraka v4 (workspace, pre-release)

Local development workspace for Haraka v4. Design: /Users/matt/Dev/research/haraka-v4-2026/ (00-RECOMMENDATION.md, 07, 08).
One npm workspace: packages grouped under `packages/{kernel,protocols,storage,services}/`, plugins under `plugins/`
([layout](docs/dev/README.md#repo-layout), decision N19). Whether it stays one repo is open until Q3 (00 §9.3).

```sh
npm ci
npm run ci        # licences, lint, format:check, typecheck, coverage gate, build
```

Rules for contributors and agents: [AGENTS.md](AGENTS.md). Tooling: [docs/dev/README.md](docs/dev/README.md).
Current state and gaps: [docs/dev/STATUS.md](docs/dev/STATUS.md).
Coming from Haraka v3: [upgrade guide](packages/kernel/haraka/v3-to-v4.md), [v3 code → v4 code](packages/kernel/haraka/internals-v3-to-v4.md).
