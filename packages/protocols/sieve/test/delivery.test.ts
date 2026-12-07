// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Sieve scripts write variables as ${name}
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import type { AccountId, JsonValue, QueueId } from '@haraka/core'
import { createDeliverService, type RecipientOutcome } from '@haraka/deliver'
import type { QueueItem } from '@haraka/queue'
import { uidRange } from '@haraka/store'
import { memoryDirectory } from '../../../services/deliver/test/support/directory.ts'
import { counts, logger, makeItem, memoryStore, stored } from '../../../services/deliver/test/support/harness.ts'
import { memoryQueue } from '../../../services/deliver/test/support/memory-queue.ts'
import {
  createQueueForward,
  createQueueSender,
  createSieveRunner,
  type ForwardSeal,
  JMAP_VACATION_ENTRY,
  metadataScriptStore,
  srsLookup,
  srsReverse,
} from '../src/index.ts'

const SRS = { secret: 'sekrit', domain: 'example.com' }

function setup(
  extra: Partial<Parameters<typeof createSieveRunner>[0]> = {},
  seal?: ForwardSeal,
  aliases: Record<string, readonly string[]> = {},
  deliverOpts: Partial<Parameters<typeof createDeliverService>[0]> = {},
) {
  const store = memoryStore()
  const queue = memoryQueue()
  const { log, lines } = logger()
  const scripts = metadataScriptStore(store)
  let clock = Date.parse('2026-11-29T10:00:00Z')
  const now = () => clock
  const directory = memoryDirectory({
    principals: [
      { name: 'alice', emails: ['alice@example.com', 'a.smith@example.com'] },
      { name: 'bob', emails: ['bob@example.com'] },
    ],
    aliases,
    domains: [{ name: 'example.com' }],
  })
  const runner = createSieveRunner({
    scripts,
    store,
    me: 'mx.example.com',
    now,
    send: createQueueSender({ queue: () => queue }),
    addresses: async (account) => (await directory.lookup(account))?.emails ?? [],
    ...extra,
  })
  const deliverer = createDeliverService({
    directory,
    store,
    log,
    sieve: runner,
    forward: createQueueForward({
      queue: () => queue,
      srs: { ...SRS, now, local: (d) => d === 'example.com' },
      ...(seal && { seal }),
    }),
    now,
    ...deliverOpts,
  })
  const deliver = async (
    text: string,
    rcpt = 'alice@example.com',
    from = 'sender@remote.example',
    notes?: Record<string, JsonValue>,
  ) => {
    const out = await deliverer.deliver(makeItem([rcpt], { from, ...(notes && { notes }) }), body(text))
    return out.get(rcpt) as RecipientOutcome
  }
  const queued = async () => {
    const out: { item: QueueItem; text: string }[] = []
    for (const item of (await queue.list({}, { limit: 100 })).items)
      out.push({ item, text: await new Response(await queue.body(item.id)).text() })
    return out
  }
  return {
    store,
    scripts,
    deliverer,
    deliver,
    queued,
    lines,
    runner,
    now,
    tick: (ms: number) => {
      clock += ms
    },
    activate: async (source: string, account = 'alice') => {
      const s = await scripts.put(account as AccountId, 'main', source)
      await scripts.activate(account as AccountId, s.id)
    },
  }
}

const body = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text))
      c.close()
    },
  })

const mail = (headers: Record<string, string> = {}, text = 'Hello.\r\n') =>
  `${Object.entries({
    From: 'Sender <sender@remote.example>',
    To: 'alice@example.com',
    Subject: 'Lunch?',
    'Message-ID': '<m1@remote.example>',
    ...headers,
  })
    .map(([k, v]) => `${k}: ${v}`)
    .join('\r\n')}\r\n\r\n${text}`

describe('delivery through the Sieve runner', () => {
  it('keeps in INBOX when the account has no script', async () => {
    const s = setup()
    const o = await s.deliver(mail())
    assert.equal(o.outcome, 'stored')
    assert.deepEqual(await counts(s.store, 'alice'), { INBOX: 1 })
  })

  it('files into a created mailbox with flags', async () => {
    const s = setup()
    await s.activate(`require ["fileinto", "mailbox", "imap4flags", "variables"];
if header :matches "subject" "*?" { addflag "\\\\Flagged"; fileinto :create "Food/\${1}"; }`)
    const o = await s.deliver(mail())
    assert.equal(o.outcome === 'stored' && o.mailbox.name, 'Food/Lunch')
    assert.deepEqual(await counts(s.store, 'alice'), { 'Food/Lunch': 1 })
  })

  it('discards and rejects', async () => {
    const s = setup()
    await s.activate('if header :contains "subject" "spam" { discard; }')
    assert.equal((await s.deliver(mail({ Subject: 'spam spam' }))).outcome, 'discarded')
    await s.activate('require "reject"; reject "Not here.";')
    const o = await s.deliver(mail())
    assert.equal(o.outcome, 'rejected')
    assert.equal(o.outcome === 'rejected' && o.reply.lines.join(' '), 'Not here.')
  })

  it('runtime errors fall back to the implicit keep', async () => {
    const s = setup()
    await s.activate('require ["ihave", "fileinto"]; fileinto "x"; error "broken";')
    assert.equal((await s.deliver(mail())).outcome, 'stored')
    assert.deepEqual(await counts(s.store, 'alice'), { INBOX: 1 })
    assert.ok(s.lines.some((l) => l.includes('broken')))
  })

  it('redirects through the outbound queue with an SRS sender and stops a loop', async () => {
    const s = setup()
    await s.activate('redirect "alice@elsewhere.example";')
    const o = await s.deliver(mail())
    assert.equal(o.outcome, 'forwarded')
    const [q] = await s.queued()
    assert.ok(q)
    assert.match(q.item.mailFrom.address, /^SRS0=.{4}=..=remote\.example=sender@example\.com$/)
    assert.equal(srsReverse(q.item.mailFrom.address, { ...SRS, now: s.now }), 'sender@remote.example')
    assert.deepEqual(
      q.item.rcpts.map((r) => r.address.address),
      ['alice@elsewhere.example'],
    )
    assert.equal(q.item.destination.class, 'remote')
    assert.match(q.text, /^X-Haraka-Sieve-Redirect: alice\r\nFrom: Sender/)
    // the redirected copy comes back: the account does not redirect it again
    const again = await s.deliver(q.text)
    assert.equal(again.outcome, 'stored')
    assert.equal((await s.queued()).length, 1)
  })

  it('seals what it forwards: the ARC set on top, over the message as it goes out (mark included)', async () => {
    const seen: { sender: string; text: string }[] = []
    const seal: ForwardSeal = async ({ item, body }) => {
      seen.push({ sender: item.mailFrom.address, text: await new Response(body).text() })
      return 'ARC-Seal: i=1; d=example.com\r\nARC-Authentication-Results: i=1; mx\r\n'
    }
    const s = setup({}, seal, { 'team@example.com': ['bob@example.com', 'far@elsewhere.example'] })
    await s.activate('redirect "alice@elsewhere.example";')
    await s.deliver(mail())
    await s.deliver(mail({ Subject: 'list' }), 'team@example.com')
    const queued = await s.queued()
    assert.equal(queued.length, 2)
    for (const q of queued)
      assert.match(q.text, /^ARC-Seal: i=1; d=example\.com\r\nARC-Authentication-Results: i=1; mx\r\n/)
    assert.match((queued[0] as { text: string }).text, /mx\r\nX-Haraka-Sieve-Redirect: alice\r\nFrom: Sender/)
    assert.match((queued[1] as { text: string }).text, /mx\r\nFrom: Sender/)
    assert.deepEqual(
      seen.map((x) => [x.sender, x.text.startsWith('X-Haraka-Sieve-Redirect: alice\r\n')]),
      [
        ['sender@remote.example', true],
        ['sender@remote.example', false],
      ],
    )
  })

  it('seals a forward of a message past max_in_memory, spooled or re-opened, over the whole message', async () => {
    const big = mail({}, 'y'.repeat(78).concat('\r\n').repeat(1024))
    const seen: string[] = []
    const seal: ForwardSeal = async ({ body }) => {
      seen.push(await new Response(body).text())
      return 'ARC-Seal: i=1; d=example.com\r\n'
    }
    const spoolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-sieve-seal-'))
    try {
      for (const reopen of [false, true]) {
        seen.length = 0
        const s = setup({}, seal, { 'team@example.com': ['far@elsewhere.example'] }, { maxInMemory: 4096, spoolDir })
        await s.activate('redirect "alice@elsewhere.example";')
        const source = () => (reopen ? { open: async () => body(big) } : body(big))
        await s.deliverer.deliver({ ...makeItem(['alice@example.com']), size: big.length }, source())
        await s.deliverer.deliver({ ...makeItem(['team@example.com']), size: big.length }, source())
        const marked = `X-Haraka-Sieve-Redirect: alice\r\n${big}`
        assert.deepEqual(seen, [marked, big])
        assert.deepEqual(
          (await s.queued()).map((q) => q.text),
          [`ARC-Seal: i=1; d=example.com\r\n${marked}`, `ARC-Seal: i=1; d=example.com\r\n${big}`],
        )
      }
      assert.deepEqual(fs.readdirSync(spoolDir), [])
    } finally {
      fs.rmSync(spoolDir, { recursive: true, force: true })
    }
  })

  it('a sealer that returns null, or throws, leaves the forward as it was', async () => {
    const quiet = setup({}, async () => null)
    await quiet.activate('redirect "alice@elsewhere.example";')
    await quiet.deliver(mail())
    assert.match((await quiet.queued())[0]?.text as string, /^X-Haraka-Sieve-Redirect: alice\r\nFrom: Sender/)
    const broken = setup({}, async () => {
      throw new Error('sealer bug')
    })
    await broken.activate('redirect "alice@elsewhere.example";')
    assert.equal((await broken.deliver(mail())).outcome, 'forwarded')
    assert.match((await broken.queued())[0]?.text as string, /^X-Haraka-Sieve-Redirect: alice\r\nFrom: Sender/)
  })

  it('keeps a local sender unrewritten', async () => {
    const s = setup()
    await s.activate('require "copy"; redirect :copy "x@elsewhere.example";')
    await s.deliver(mail({ From: 'bob@example.com' }), 'alice@example.com', 'bob@example.com')
    const [q] = await s.queued()
    assert.equal(q?.item.mailFrom.address, 'bob@example.com')
    assert.deepEqual(await counts(s.store, 'alice'), { INBOX: 1 })
  })

  it('sends one vacation response per sender and period', async () => {
    const s = setup()
    await s.activate('require "vacation"; vacation :days 2 :subject "Away" "I am away until Monday.";')
    assert.equal((await s.deliver(mail())).outcome, 'stored')
    let q = await s.queued()
    assert.equal(q.length, 1)
    const reply = q[0] as { item: QueueItem; text: string }
    assert.equal(reply.item.mailFrom.address, '')
    assert.deepEqual(
      reply.item.rcpts.map((r) => [r.address.address, r.params.NOTIFY]),
      [['sender@remote.example', 'NEVER']],
    )
    assert.match(reply.text, /^From: alice@example\.com\r\nTo: <sender@remote\.example>\r\nSubject: Away\r\n/)
    assert.match(reply.text, /\r\nIn-Reply-To: <m1@remote\.example>\r\nReferences: <m1@remote\.example>\r\n/)
    assert.match(reply.text, /\r\nAuto-Submitted: auto-replied \(vacation\)\r\n/)
    assert.match(reply.text, /\r\n\r\nI am away until Monday\.$/)
    await s.deliver(mail({ 'Message-ID': '<m2@remote.example>' }))
    assert.equal((await s.queued()).length, 1, 'a second message in the period gets no response')
    s.tick(2 * 86_400_000 + 1)
    await s.deliver(mail({ 'Message-ID': '<m3@remote.example>' }))
    q = await s.queued()
    assert.equal(q.length, 2, 'after the period the sender gets a response again')
  })

  it('does not answer lists, automated mail, or mail not addressed to the user', async () => {
    const s = setup()
    await s.activate('require "vacation"; vacation "Away.";')
    await s.deliver(mail({ 'List-Id': '<list.example>' }))
    await s.deliver(mail({ 'Auto-Submitted': 'auto-generated' }))
    await s.deliver(mail({ Precedence: 'bulk' }))
    await s.deliver(mail({ To: 'someone@else.example' }))
    await s.deliver(mail(), 'alice@example.com', 'MAILER-DAEMON@remote.example')
    await s.deliver(mail(), 'alice@example.com', '')
    assert.equal((await s.queued()).length, 0)
    // an address the directory knows counts as the user's
    await s.deliver(mail({ To: 'a.smith@example.com' }))
    assert.equal((await s.queued()).length, 1)
  })

  it('applies an enabled JMAP VacationResponse without a script', async () => {
    const s = setup()
    await s.store.ensureAccount('alice' as AccountId)
    const account = await s.store.open('alice' as AccountId)
    const value = {
      id: 'singleton',
      isEnabled: true,
      subject: 'OOO',
      textBody: 'Out.',
      htmlBody: '<p>Out.</p>',
      updatedAt: 3,
    }
    await account.setMetadata(null, [
      { name: JMAP_VACATION_ENTRY, value: new TextEncoder().encode(JSON.stringify(value)) },
    ])
    await account.close()
    await s.deliver(mail())
    const [q] = await s.queued()
    assert.ok(q)
    assert.match(q.text, /Subject: OOO\r\n/)
    assert.match(q.text, /Content-Type: multipart\/alternative/)
    assert.ok(q.text.includes(Buffer.from('<p>Out.</p>').toString('base64')))
  })

  it('tracks duplicates only after a successful run', async () => {
    const s = setup()
    await s.activate('require ["duplicate", "fileinto", "mailbox"]; if duplicate { fileinto :create "Dupes"; }')
    await s.deliver(mail())
    await s.deliver(mail())
    assert.deepEqual(await counts(s.store, 'alice'), { INBOX: 1, Dupes: 1 })
  })

  it('includes personal scripts', async () => {
    const s = setup()
    await s.scripts.put(
      'alice' as AccountId,
      'lists',
      'require ["fileinto", "mailbox", "include"]; if exists "list-id" { fileinto :create "Lists"; return; }',
    )
    await s.activate('require ["include", "fileinto"]; include :personal "lists"; include :optional "nope";')
    const o = await s.deliver(mail({ 'List-Id': '<l.example>' }))
    assert.equal(o.outcome === 'stored' && o.mailbox.name, 'Lists')
    assert.deepEqual(await counts(s.store, 'alice'), { Lists: 1 })
  })

  it('sends a mailto notification', async () => {
    const s = setup()
    await s.activate(
      'require ["enotify"]; notify :importance "1" :message "New mail from boss" "mailto:alice@phone.example?body=Check%20it";',
    )
    await s.deliver(mail())
    const [q] = await s.queued()
    assert.ok(q)
    assert.equal(q.item.mailFrom.address, 'alice@example.com')
    assert.match(q.text, /Subject: New mail from boss\r\n/)
    assert.match(q.text, /Auto-Submitted: auto-notified\r\n/)
    assert.match(q.text, /\r\n\r\nCheck it$/)
  })

  it('without a send seam drops responses with a warning', async () => {
    const s = setup({ send: undefined })
    await s.activate('require "vacation"; vacation "Away.";')
    assert.equal((await s.deliver(mail())).outcome, 'stored')
    assert.ok(s.lines.some((l) => l.includes('no outbound transport')))
  })

  it('stores the copy with the header editheader left', async () => {
    const s = setup()
    await s.activate('require "editheader"; addheader "X-Filtered" "by sieve"; deleteheader "message-id";')
    await s.deliver(mail())
    assert.equal(
      await stored(s.store, 'alice', 'INBOX'),
      `X-Filtered: by sieve\r\n${mail().replace('Message-ID: <m1@remote.example>\r\n', '')}`,
    )
  })

  it('stored copy is the original message', async () => {
    const s = setup()
    await s.activate('keep;')
    await s.deliver(mail())
    assert.equal(await stored(s.store, 'alice', 'INBOX'), mail())
    assert.equal(typeof ('Q' as QueueId), 'string')
  })
})

describe('the same Sieve results for a message held in memory and one streamed past max_in_memory', () => {
  const spoolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-sieve-stream-'))
  after(() => fs.rmSync(spoolDir, { recursive: true, force: true }))

  const attachment = Buffer.alloc(48 * 1024, 'attachment bytes ')
    .toString('base64')
    .replace(/.{76}/g, '$&\r\n')
  const large = mail(
    { Subject: 'Quarterly report', 'Content-Type': 'multipart/mixed; boundary="b1"', 'MIME-Version': '1.0' },
    `--b1\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nThe needle is =\r\nhere.\r\n--b1\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n\r\n${attachment}\r\n--b1--\r\n`,
  )
  const script = `require ["fileinto", "mailbox", "body", "copy", "imap4flags", "editheader", "relational", "comparator-i;ascii-numeric"];
addheader "X-Filtered" "yes";
if body :text :contains "needle is here" { addflag "\\\\Flagged"; fileinto :create "Found"; }
if header :contains "subject" "report" { redirect :copy "boss@elsewhere.example"; }
if size :over 40K { fileinto :create "Big"; }
if body :raw :contains "--b1--" { keep; }`

  /** Everything the delivery produced: outcomes, each mailbox's bytes, the redirected copies. */
  async function run(deliverOpts: Partial<Parameters<typeof createDeliverService>[0]>, reopen: boolean) {
    const s = setup({}, undefined, {}, deliverOpts)
    await s.activate(script)
    const bytes = new TextEncoder().encode(large)
    const source = reopen ? { open: async () => body(large) } : body(large)
    const outcomes = await s.deliverer.deliver({ ...makeItem(['alice@example.com']), size: bytes.length }, source)
    const boxes = await counts(s.store, 'alice')
    const mailboxes: Record<string, string> = {}
    for (const name of Object.keys(boxes)) mailboxes[name] = await stored(s.store, 'alice', name)
    const flags: Record<string, unknown> = {}
    const account = await s.store.open('alice' as AccountId)
    for (const mb of await account.mailboxes())
      for await (const page of account.fetchMeta(mb.id, uidRange(1, 100), ['flags'], {}))
        flags[mb.name] = page.map((m) => m.flags)
    await account.close()
    const queued = (await s.queued()).map((q) => ({ to: q.item.rcpts.map((r) => r.address.address), text: q.text }))
    // a mailbox created by fileinto takes its UIDVALIDITY from the clock: compare the rest
    const sameAcrossRuns = JSON.parse(JSON.stringify(outcomes, (k, v) => (k === 'uidValidity' ? undefined : v)))
    return { outcomes: sameAcrossRuns, boxes, mailboxes, flags, queued }
  }

  it('files, flags, edits and redirects alike below and above the threshold', async () => {
    const memory = await run({ maxInMemory: 1 << 20 }, false)
    assert.deepEqual(memory.boxes, { Found: 1, Big: 1, INBOX: 1 })
    assert.equal(memory.queued.length, 1)
    assert.deepEqual(memory.flags.Found, [['\\Flagged']])
    assert.match(memory.mailboxes.INBOX ?? '', /^X-Filtered: yes\r\n/)
    assert.deepEqual(await run({ maxInMemory: 4096, spoolDir }, false), memory, 'spooled')
    assert.deepEqual(await run({ maxInMemory: 4096, spoolDir }, true), memory, 're-opened from its source')
    assert.deepEqual(fs.readdirSync(spoolDir), [])
  })
})

describe('backscatter: unverified envelope senders', () => {
  const UNVERIFIED = { sender_auth: { verified: false, by: null, spf: 'softfail' } }

  it('no vacation response goes to an unverified sender, and none is tracked', async () => {
    const s = setup()
    await s.activate('require "vacation"; vacation "Away.";')
    assert.equal((await s.deliver(mail(), undefined, undefined, UNVERIFIED)).outcome, 'stored')
    assert.deepEqual(await s.queued(), [])
    assert.ok(s.lines.some((l) => l.includes('vacation: no response to sender@remote.example (sender not verified)')))
    // the same sender, verified later, still gets the response: the suppressed one was not tracked
    await s.deliver(mail({ 'Message-ID': '<m2@remote.example>' }))
    assert.equal((await s.queued()).length, 1)
  })

  it('a redirect of mail from an unverified sender gets an SRS address bounces to it are refused for', async () => {
    const s = setup()
    await s.activate('redirect "alice@elsewhere.example";')
    assert.equal((await s.deliver(mail(), undefined, undefined, UNVERIFIED)).outcome, 'forwarded')
    const [q] = await s.queued()
    const sender = q?.item.mailFrom.address ?? ''
    assert.match(sender, /^SRS0=.{4}=..=remote\.example=sender@example\.com$/)
    assert.deepEqual(srsLookup(sender, { ...SRS, now: s.now }), { address: 'sender@remote.example', verified: false })
    assert.deepEqual(q?.item.notes.sender_auth, UNVERIFIED.sender_auth)
  })
})
