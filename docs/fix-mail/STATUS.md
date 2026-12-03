# fix-mail STATUS

Fixes from the reviews of 4d7ee76d..main (/tmp/review-rev-mailpath.md, /tmp/review-rev-storage.md). One commit
per item (item 9 added by the parent), each with a test that failed before the fix (items 5 and 6 are speed only: numbers below).

## Done

1. **smtp: pipelined `BDAT n LAST` over 1 MiB behind a pending reply.** The engine cap (`MAX_PENDING_COMMAND_BYTES`,
   `SmtpServerOptions.maxPendingCommandBytes`) closed the session with no reply. Removed: the wire driver pauses reading
   once `engine.buffered` passes `readHighWaterMark` (1 MiB in create-server.ts). Tests: the 2 MiB BDAT transaction
   completes (server-engine.test.ts); smtp/test/wire.test.ts floods 20 MiB of pipelined RCPT behind a held MAIL reply
   and before the banner. The engine holds at most HWM + one read, the session stays open, the client cannot write.
   Rows added in docs/wp0/changes.md and docs/x-v3audit/DECISIONS.md D6.
2. **outbound `SmtpClient`: overlapping waits.** The one wake slot became a list. The shared timer and `close()` wake
   every waiter. Test: the reviewer's repro (data() pending, then quit() or close()) in outbound/test/edges.test.ts.
3. **store-sqlite client: oversized reply frame.** The client catches the `FrameReader` error and destroys the socket;
   'close' rejects the pending calls with `STORE_UNAVAILABLE`.
4. **store-sqlite: `appendRaw` over 128 MiB.** The frame cap follows store.ini `max_message_size`: the cap is
   max(128 MiB, max_message_size + 1 MiB). It is passed store-service → `startStoreProcesses` → `--max-message-size`
   → `serveDriver`. I chose this over streaming because one frame per append is the p-scale design and the cap stays
   a guard. Also fixed: `FrameReader` copied the whole partial frame on every socket chunk. A 128 MiB append did not
   finish in 60 s; it now takes about 1 s. A 50 MB append (the default limit) paid this cost too.
5. **legacy config memo.** Paths are resolved and validated once per (root, overrides, name). Watch tracking runs only
   on a miss. The traversal guard and the watcher tests are unchanged.
6. **haraka body `#findSeparator`.** It jumps between lines with `indexOf(LF)` and checks only each line's leading CRs.
   New test: the CRs of `\r\r\n` split across chunks.
7. **deliver `max_expansion`.** deliver.ini `[main] max_expansion` (default 10000) is passed to
   `DeliverServiceOptions.maxExpansion`. Tests: a 1200-member list forwards by default, and a cap of 1000 refuses it
   with 5.4.6 (deliver). A server with `max_expansion = 2` refuses an alias at RCPT (haraka suite.test.ts). Documented
   in the deliver README and the haraka README; noted in docs/sec-deep-r3/DECISIONS.md D3.
8. **queue `#mine`/`#gone`.** Gated on the watch. Test: a watching store, exclusive or not, does no `stat` of its own
   files after enqueue, lease and complete. Before the fix, an exclusive store did 19.
9. **haraka http: failed upgrade.** A throw or rejection from `mount.upgrade()` is logged with the connection id and
   destroys the socket. Before, a throw hung the client and a rejection went unhandled. `HttpMount.upgrade` may now
   return a promise. Test: compose.test.ts `/ws-throws` and `/ws-rejects`.

## Numbers (node 24, macOS)

- Item 5, memo hit on results.ini: 2,550 ns per call before, 1,250 after (4d7ee76d: 1,540).
- Item 6, scan of a 3.7 KB header: 3.4–5.0 µs before, 0.9 µs after.

## Notes

- Item 8 (b), the growth with `watch: false`, has no direct test. The sets are private. It uses the same gate that
  the item 8 test covers.
