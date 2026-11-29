# @haraka/webmail

A JMAP-only webmail for Haraka: a single-page app (Preact) and the service that serves it at `/webmail` on the
shared HTTP listener. The interaction model follows Fastmail's web client: split view, conversations, keyboard
shortcuts (`?` lists them), search operators, undo for every action, undo send.

Enable it with a line in `config/services`:

```
@haraka/webmail
```

Settings live in `webmail.ini`:

```ini
[main]
title=Example Mail
session_url=/.well-known/jmap   ; the JMAP session resource
auth_url=/auth                  ; sign-in endpoints
undo_send=10s
assets=                         ; the built app; empty = this package's ui-dist

[csp]
connect=                        ; extra origins the app may call (JMAP on another host)
```

Development: `npm run dev -w @haraka/webmail` serves the app with an in-memory JMAP server on
http://127.0.0.1:26080/webmail/ (alice@example.com / alice-password). `npm run e2e -w @haraka/webmail` runs the
Playwright suite. Design decisions: `docs/webmail/DECISIONS.md`.
