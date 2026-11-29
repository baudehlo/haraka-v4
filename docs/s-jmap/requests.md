# s-jmap requests

| # | To | Request | Why |
|---|---|---|---|
| R1 | s-server (`packages/haraka/src/service.ts`) | Say how an `auth: 'user'` HttpMount learns the principal (e.g. a `principal` argument to `handle`, or a WeakMap keyed by Request). Also an optional `HttpMount.upgrade(req, socket, head)` for WebSocket routes; JMAP exposes `service.jmap.upgrade` for `/jmap/ws` | RFC 8887 needs the HTTP upgrade, which WHATWG Request/Response cannot carry |
| R2 (done by s-jmap) | store owner | `Change` `expunge` (and `mailbox-delete`) entries carry the `emailIds` of the removed copies | JMAP `/changes` can then name a destroyed email after a restart (DECISIONS J4) |
| R3 (done by s-jmap) | store owner | `AccountStore.setSpecialUse(mailbox, uses)` and `setSortOrder(mailbox, n)` | JMAP Mailbox/set updates `role` and `sortOrder` (J23) |
| R4 (done, approved: N5) | store owner | Thread assignment at append. A rule that needs no lookup and keeps THREADID immutable: in `createStoreService.newMessage`, `threadId = 'T' + base64url(sha256(root)).slice(0, 16)` where `root` = `index.thread.references[0] ?? index.thread.inReplyTo ?? index.thread.messageId`; null (a new random thread) when there is none | Today every message starts its own thread (verified 2026-11-29), so JMAP Thread and IMAP THREADID never group a conversation; the webmail's conversation view needs it |
| R5 (done by s-jmap) | store owner | `AccountStore.setMetadata` returns the commit MODSEQ | Exact object states for JMAP (J8) |
| R6 | s-server (examples/suite) | Add `@haraka/jmap` to `examples/suite/config/services` and a `jmap.ini` (`[main] hostname=mail.suite.test`); route the HTTP listener's `upgrade` event for `/jmap/ws` to `service.jmap.upgrade` (R1). In a smoke run the suite's SMTP answered `451 Queuing declined or disabled` at end of DATA | So mail delivered over SMTP shows up in JMAP and the webmail |
