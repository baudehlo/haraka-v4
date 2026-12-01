# Haraka v4 (workspace, pre-release)

Local development workspace for Haraka v4. Design: /Users/matt/Dev/research/haraka-v4-2026/ (00-RECOMMENDATION.md, 07, 08).
The repo layout (one workspace for core packages) is provisional until decision Q3 (00 §9.3) is settled.

```sh
npm ci
npm run ci        # licences, lint, format:check, typecheck, coverage gate, build
```

Rules for contributors and agents: [AGENTS.md](AGENTS.md). Tooling: [docs/dev/README.md](docs/dev/README.md).
Current state and gaps: [docs/dev/STATUS.md](docs/dev/STATUS.md).
Coming from Haraka v3: [upgrade guide](packages/haraka/v3-to-v4.md), [v3 code → v4 code](packages/haraka/internals-v3-to-v4.md).
