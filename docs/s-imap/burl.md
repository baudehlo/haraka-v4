# BURL (RFC 4468) and URLAUTH: notes for submission (s-server)

IMAP side, built in `packages/protocols/imap`: GENURLAUTH, URLFETCH and RESETKEY (RFC 4467) with the INTERNAL mechanism, and a
function submission can call directly instead of logging in to IMAP.

## What submission does for `BURL <url> [LAST]`

1. The client authenticated to submission as `user` (the SASL identity's `username`).
2. Fetch the bytes in-process:

   ```ts
   import { fetchUrlauth } from '@haraka/imap'
   const bytes = await fetchUrlauth(url, { user, submit: true }, openOwner, Date.now(), signal)
   ```

   - `openOwner(owner)` returns the URL owner's `AccountStore` (`StoreService.open(account)` after a directory lookup of
     the login in the URL), or null. `fetchUrlauth` closes it.
   - `submit: true` lets `;URLAUTH=submit+<user>` URLs validate, only for that user. `user+X` needs `user === X`;
     `authuser` and `anonymous` validate for any authenticated user (this server treats anonymous as authuser).
   - Null means the URL did not validate (bad token, revoked key, expired, no such message or section, UIDVALIDITY
     changed). Answer `554 5.7.0` (RFC 4468 §5), and do not say why.
3. Append the bytes to the message being built (BURL may be mixed with BDAT chunks; `LAST` ends the message).
4. Advertise `BURL imap` in EHLO only when the IMAP service runs in the same server (the store is shared).

## Keys and tokens

- One 16-byte random key per mailbox, kept as the private METADATA entry `/private/vendor/haraka/urlauth-key` of the
  mailbox (hidden from GETMETADATA and LIST RETURN (METADATA)). It is deleted with the mailbox; RESETKEY replaces
  it (one mailbox) or removes all keys.
- Token: `01` (algorithm version) + the first 16 bytes of HMAC-SHA256(key, URL rump) in hex, so a later algorithm can
  be told apart (RFC 4467 §10).
- `URLAUTH=BINARY` (RFC 5524) is not implemented.

## Not done

- No progressive delay after failed URL validations (RFC 4467 §10 MAY).
- No `submit+` role for a separate submission login over IMAP URLFETCH: submission uses the function above.
