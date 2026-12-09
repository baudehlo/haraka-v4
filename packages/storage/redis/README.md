# @haraka/redis

A small Redis and Valkey client over `node:net`: RESP2 encoding and parsing, and commands with replies. Used by
`@haraka/notify` (pub/sub) and `@haraka/shaping-cluster` (shaping state).

## What it does

- `createRedisClient`: one connection, made on the first command and again on the first command after it drops (no
  reconnect loop or queue: a command while Redis is down fails at once). Replies are matched to commands in order, so
  commands pipeline. AUTH and SELECT run first on each connection; a refused one fails the commands behind it with its
  error. A command in flight when the connection drops fails: whether Redis applied it is unknown.
- `redisEndpoint`: host, port, user, password and database from a `redis://` URL or options. Any other scheme
  (`rediss://`, TLS) is refused: the client would send the password unencrypted.

## Public API

- `createRedisClient({ url | host, port, username?, password?, db? })` → `RedisClient`: `command(args)` resolves with
  the reply (rejects with `RespError` for an error reply), `close()`.
- `redisEndpoint(opts)`, `RedisEndpointOptions`.
- `encodeCommand(args)`, `createRespParser()`, `RespError`, `RespValue`.

## Configuration

None read by the package.

## Standards

- Redis RESP2; works with Valkey.

## Depends on / used by

- Depends on: nothing.
- Used by: `@haraka/notify`, `@haraka/shaping-cluster`.

## Tests

```sh
node --test 'packages/storage/redis/test/*.test.ts'   # starts and removes a valkey/valkey container (Docker)
```

## Limits and gaps

- One endpoint: no TLS, Redis Cluster or Sentinel. RESP3 is not negotiated.
