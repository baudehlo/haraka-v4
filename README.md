# Haraka v4 (workspace, pre-release)

Local development workspace for Haraka v4. Design: /Users/matt/Dev/research/haraka-v4-2026/ (00-RECOMMENDATION.md, 07, 08).
One npm workspace: packages grouped under `packages/{kernel,protocols,storage,services}/`, plugins under `plugins/`
([layout](docs/dev/README.md#repo-layout)).

```sh
npm ci
npm run ci        # licences, lint, format:check, typecheck, coverage gate, build
```

Rules for contributors and agents: [AGENTS.md](AGENTS.md). Tooling: [docs/dev/README.md](docs/dev/README.md).
User guide: [docs/guide](docs/guide/README.md). Benchmarks: [docs/BENCHMARKS.md](docs/BENCHMARKS.md) ([HTML with charts](docs/BENCHMARKS.html)), bulk sending:
[docs/BENCHMARKS-BULK.md](docs/BENCHMARKS-BULK.md) ([HTML](docs/BENCHMARKS-BULK.html)). Open questions:
[docs/OPEN-QUESTIONS.md](docs/OPEN-QUESTIONS.md).
Coming from Haraka v3: [upgrade guide](packages/kernel/haraka/v3-to-v4.md), [v3 code → v4 code](packages/kernel/haraka/internals-v3-to-v4.md).
