# Linux CI (2026-12-03)

The suite had only run on macOS. Reproduced in an `ubuntu:24.04` container as non-root `runner`, in a git checkout,
with the host Docker socket and host network; Node 24.12.0, 24.23 and 26.14. `npm run ci` passes there and on macOS.

## Linux or Node differences

| File | Cause | Fix |
|---|---|---|
| `packages/storage/queue/src/fs-store.ts` | A directory with a queue-file name was read as a file. Where an empty directory reports size 0 (OrbStack overlay), it failed as a 0-byte file and was renamed `error.<name>`; on ext4 and APFS the read fails with EISDIR and it is skipped. | Skip anything that is not a regular file. Test: `queue/test/fs-store.test.ts` "unreadable files". |
| `plugins/external/src/mtahooks/runner.ts` | From Node 25 `--permission` also denies network access, the scanner's own unix socket included. Every spawned Node scanner died at `listen` on Node 26. | Pass `--allow-net` where the flag exists. |
| `bench/outbound/v3.ts`, `bench/mailbox/run.ts` | procps `ps -o time` prints whole seconds, so v3 and mailbox CPU per message was 0 or quantised on Linux, the perf job's platform. | Read utime + stime from `/proc/<pid>/stat` on Linux. |
| `packages/storage/store-sqlite/src/rpc.ts` | The store process never answered `$return`, and a blob stream's `cancel()` awaits it. It settled only when a `$next` already in flight answered under the same id. Node 24.12's ReadableStream does not pull ahead after a read, so `cancel()` hung (`pack-shards.test.ts`, 300 s). A cancel before any read hangs on every version. | Answer `$return` with `end`. Test: `pack-shards.test.ts` cancels before reading. |
| `conformance/lib/docker.ts` | `reapOrphans` checked the owner pid in its own pid namespace. A run inside a container that shares the Docker socket reaped the host's live test containers, and the reverse. | Label `haraka-v4.test-owner=<hostname>/<pid>`; reap only this host's. |

## Tests that depended on the host

| File | Cause | Fix |
|---|---|---|
| `packages/kernel/testing/test/fixtures.test.ts` | Expected binding UDP port 1 to fail. As root, or with `ip_unprivileged_port_start=0` (Docker default), it succeeds and the open socket hung the file. | Bind the busy port of the running server: EADDRINUSE. |
| `packages/services/outbound/test/dane.test.ts` | Queried 127.0.0.1:1 expecting no answer; the leaked server above answered it. | Query a just-released port. |
| `packages/kernel/core/test/public-net.test.ts` | `localhost` resolves to 127.0.0.1 twice on Debian/Ubuntu (`::1 localhost` in /etc/hosts). | Look up the literal `127.0.0.1`. |
| `plugins/external/test/{policy,milter}.test.ts` | c-ares answers the PTR of 127.0.0.1 from /etc/hosts there (`ip6-localhost`); macOS has none. | `noPtr` plugin (`haraka/test/support.ts`) answers `lookup_rdns`. |
| `packages/protocols/wire/test/driver.test.ts` | Binding 192.0.2.1 fails with EADDRNOTAVAIL unless `net.ipv4.ip_nonlocal_bind=1`, then connect fails with ENETUNREACH. A second listener shared the port through SO_REUSEPORT. | Match the address in either error; second listener `reusePort: false`. |
| `test/bench/harness.test.ts` | Fake targets used fixed ports 30000-49990, inside the Linux ephemeral range (32768-60999); under the full suite one was taken and the scenario timed out. | Ports from a port-0 bind; the `dead` target listens on nothing. |
| `test/bench/smtpgen.test.ts` | Expected 1000 messages to take over 50 ms; Linux loopback is faster. | No message cap: only the deadline can end the session. |

## Open: the Node 24.12.0 floor (`engines`, CI matrix)

After the `$return` fix, `npm run ci` on Node 24.12.0 fails these; Linux plays no part. Passing from:

| Test | Cause | Passes from |
|---|---|---|
| `jmap/test/email-set.test.ts` "decodes charsets", `message-index/test/index.test.ts` "windows-1252", `conformance/search/kit.ts` "charset and encoded-word corpus" (fts5, memory, postgres) | `TextDecoder('windows-1252')` decodes 0x80-0x9F as Latin-1. | 24.14.0 |
| `haraka/test/certs-operator.test.ts` "SNI from the service cert store" | A cert-store SNI certificate is not served; cause not traced. | 24.20.0 |
| `jmap/test/push/vapid.test.ts` "rejects malformed keys" | `createPrivateKey` accepts a JWK whose x/y do not match d, so a mismatched VAPID key pair signs. | after 24.20.0 (24.22 passes) |

Raise the floor to 24.22, or fix each (a windows-1252 table, ECDH-derived public key check, trace the SNI case).

## Container artefacts (no change)

- `spawn docker ENOENT` (postgres, redis, s3, ldap, cluster, search-postgres): no Docker CLI in the first container. Pass with the socket mounted.
- Root user: `blob-fs`, `blob-pack`, `queue` "unreadable" permission tests cannot fail as root. Pass as non-root.
- No `.git`: `test/tools/untracked-guard.test.ts`. Passes in a git checkout.
- `packages/kernel/haraka/test/workers-linux.test.ts` bind-mounts a temp dir into a container; the daemon must see the same path. Passes with `TMPDIR` on a path shared with the daemon, as on a GitHub runner.
- `mtahooks` HTTPS client certificate and `imap/test/sharing-matrix.test.ts` did not reproduce as non-root.

## Reproduce

`/tmp/linux-ci/Dockerfile` (ubuntu:24.04, Node from `node:<v>`, Docker CLI, user `runner` uid 1001) and
`/tmp/linux-ci/run.sh`: the repo is copied to `/tmp/linux-ci/w` and mounted at the same path, so bind mounts resolve
for the host daemon. The runs mounted an Ubuntu-style `/etc/hosts` (`::1 localhost ip6-localhost ip6-loopback`).

```sh
docker run --rm --network host --group-add 0 -u runner -e TMPDIR=/tmp/linux-ci/tmp \
  -v /var/run/docker.sock:/var/run/docker.sock -v /tmp/linux-ci:/tmp/linux-ci lci:26 /tmp/linux-ci/run.sh ci
```
