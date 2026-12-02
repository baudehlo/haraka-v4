# x-dist STATUS

Branch `x-dist` (from `main` at `bbb99ac6`). Runs compiled JS (`dist/*.js`) instead of runtime `.ts` type stripping in the Docker image and built child processes.

Decisions: [DECISIONS.md](DECISIONS.md). Shared-file requests: [requests.md](requests.md).

## Done

| Part | Where | Verification |
| --- | --- | --- |
| Repo-wide audit of `fork`, `spawn`, `new URL`, `import.meta`, and `path.join` across `packages/**` and `plugins/**` | `packages/storage/store-sqlite/src/supervisor.ts`, `packages/storage/search-fts5/src/process.ts` | Matched sibling child process entrypoints (`process${ext}`, `host${ext}`) to the running module's extension; works identically from `src/*.ts` and `dist/*.js` |
| Compiled-JS staging script | `tools/dist-stage.ts`, `test/tools/dist-stage.test.ts` | Rewrites workspace `exports` and `bin` from `./src/*.ts` to `./dist/*.js`, updates and chmods `node_modules/.bin/*` symlinks, strips `src/`, `ui/`, `test/`, `e2e/`, `.d.ts`, and `.map` |
| Docker compiled-JS build & entrypoint | `packages/kernel/bundle/docker/Dockerfile`, `packages/kernel/bundle/docker/entrypoint.sh`, `packages/kernel/bundle/README.md` | `docker build` produces an image with 0 `.ts` files and 0 `src/` dirs; `conformance/admin/docker/smoke.ts` passes all 5 steps |

## Measured before (`src/*.ts`) vs after (`dist/*.js`)

Measured in Docker (`node:26-slim`, read-only root, non-root `node` user) with `smtp.ini [main] nodes=2` and `store.ini [processes] count=2`, exercising HTTPS (`/admin/`, `/webmail/`, `/api/v1/livez`), SMTPS 465 AUTH + delivery, and IMAPS 993 `SEARCH TEXT` (which also starts FTS5 hosts).

### Idle after startup (`nodes=2`, 2 store processes + 1 supervisor = 5 processes)

| Role | Count | Before RSS (avg) | After RSS (avg) | Delta RSS | Before PSS (avg) | After PSS (avg) | Delta PSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| supervisor | 1 | 133.2 MB | 105.6 MB | -27.6 MB | 87.6 MB | 64.4 MB | -23.2 MB |
| worker (`--max-semi-space-size=8`) | 2 | 166.4 MB | 136.9 MB | -29.5 MB | 118.5 MB | 93.3 MB | -25.1 MB |
| store-sqlite process | 2 | 97.9 MB | 66.4 MB | -31.5 MB | 55.0 MB | 28.2 MB | -26.8 MB |
| **Total (5 procs)** | **5** | **661.7 MB** | **512.2 MB** | **-149.6 MB** | **434.5 MB** | **307.4 MB** | **-127.1 MB** |

### After SMTP + IMAP SEARCH + HTTPS smoke (adds 2 FTS5 host processes = 7 processes)

| Role | Count | Before RSS (avg) | After RSS (avg) | Delta RSS | Before PSS (avg) | After PSS (avg) | Delta PSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| supervisor | 1 | 133.5 MB | 105.9 MB | -27.6 MB | 85.6 MB | 62.8 MB | -22.8 MB |
| worker (`--max-semi-space-size=8`) | 2 | 168.5 MB | 139.6 MB | -28.9 MB | 117.3 MB | 93.2 MB | -24.1 MB |
| store-sqlite process | 2 | 99.4 MB | 68.1 MB | -31.3 MB | 53.6 MB | 27.4 MB | -26.2 MB |
| search-fts5 host | 2 | 99.2 MB | 62.8 MB | -36.4 MB | 53.2 MB | 25.6 MB | -27.6 MB |
| **Total (7 procs)** | **7** | **867.9 MB** | **647.1 MB** | **-220.8 MB** | **533.8 MB** | **355.2 MB** | **-178.7 MB** |

### Startup, image size, and conformance smoke

- Startup to 2 workers ready + listening: **3.42 s → 1.06 s** (3.2× faster, -2.36 s).
- Docker image size: **310.4 MB → 299.0 MB** (-11.5 MB).
- `.ts` files in runtime image: **1339 → 0** (`src/` dirs: **0**).
- `node conformance/admin/docker/smoke.ts haraka:4-xdist`: **5/5 ok** (quickstart + listening, SMTPS 465 AUTH + delivery, IMAPS 993 LOGIN + SEARCH, HTTPS 443 `/admin/` + `/webmail/` 200 200, non-root `node` with read-only root).

## Re-run commands

```sh
node --test test/tools/dist-stage.test.ts
docker build -f packages/kernel/bundle/docker/Dockerfile -t haraka:4-xdist .
node conformance/admin/docker/smoke.ts haraka:4-xdist
docker rmi -f haraka:4-xdist
npm run ci
```

## Gaps

None.
