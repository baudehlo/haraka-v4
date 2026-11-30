import { startSharingServer, MESSAGE, appendVia } from './support/sharing.ts'
const s = await startSharingServer()
const alice = await s.actor('alice')
const owner = await s.sharing.openMail(alice, 'alice' as never)
const inbox = (await owner.find('INBOX'))!.id
await appendVia(owner, inbox, MESSAGE(1))
await owner.setAcl(inbox, { identifier: 'bob' as never, rights: 'lrsa' })
await owner.setAcl(inbox, { identifier: 'team' as never, rights: 'lr' })
const sub = (await owner.createMailbox('Projects/X', {}, { protocol: 'imap', session: null })).id
await owner.setAcl(sub, { identifier: 'bob' as never, rights: 'lr' })
const c = await s.connect('bob')
for (const cmd of [
  'NAMESPACE',
  'LIST "" "*"',
  'LIST "" "%"',
  'LIST "" "Other Users/%"',
  'LIST (SUBSCRIBED) "" "*" RETURN (MYRIGHTS STATUS (MESSAGES UNSEEN))',
  'LSUB "" "*"',
  'GETACL "Other Users/alice/INBOX"',
  'MYRIGHTS "Other Users/alice/INBOX"',
  'LISTRIGHTS "Other Users/alice/INBOX" alice',
  'LISTRIGHTS "Other Users/alice/INBOX" carol',
  'SETACL "Other Users/alice/INBOX" dave lr',
  'SETACL "Other Users/alice/INBOX" nobody lr',
  'SETACL "Other Users/alice/INBOX" support lr',
  'SETACL "Other Users/alice/INBOX" alice lr',
  'SETACL "Other Users/alice/INBOX" carol lrz',
  'SETACL "Other Users/alice/INBOX" carol +lr',
  'GETACL "Other Users/alice/INBOX"',
  'GETQUOTAROOT "Other Users/alice/INBOX"',
  'GETQUOTA "Other Users/alice"',
  'GETQUOTAROOT INBOX',
  'SELECT "Other Users/alice/Projects"',
  'SELECT "Other Users/nobody/INBOX"',
  'SELECT "Other Users/alice/Nope"',
  'SELECT "Other Users/alice"',
  'CREATE "Other Users"',
  'CREATE "Other Users/alice/new"',
  'CREATE "Other Users/zed/new"',
  'ENABLE CONDSTORE',
  'SELECT "Other Users/alice/INBOX"',
  'FETCH 1 (FLAGS BODY[])',
  'FETCH 1 (FLAGS MODSEQ)',
  'STATUS "Other Users/alice/INBOX" (UNSEEN)',
  'RENAME "Other Users/alice/INBOX" Foo',
  'COPY 1 INBOX',
  'MOVE 1 INBOX',
]) {
  console.log('>>', cmd)
  console.log((await c.run(cmd)).join('\n'))
}
console.log('alice unseen', (await owner.status(inbox)).unseen)
c.close()
await s.close()
