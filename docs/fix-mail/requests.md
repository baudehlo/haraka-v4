# fix-mail requests

CHANGELOG lines for the maintainer:

- fix(smtp): backpressure pipelined commands
- fix(outbound): settle every reply wait on close
- fix(store-sqlite): close on an oversized reply
- fix(store-sqlite): frame cap follows message size
- perf(legacy): validate config paths on a miss
- perf(haraka): find the header end line by line
- feat(deliver): add [main] max_expansion
- fix(queue): gate own-change sets on the watch
- fix(haraka): handle a failed HTTP upgrade
