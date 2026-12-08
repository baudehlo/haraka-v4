import { defineNote, definePluginFor, definePolicyFor, type MessageBody, quarantine } from '@haraka/core'
import { type Infer, schema } from '@haraka/config/schema'
import type { DeliverHooks } from '@haraka/deliver'
import type { SmtpHooks } from '@haraka/smtp'

/** Set on the transaction when findings say "Junk"; it travels in the queue item's notes to the delivery step. */
export const junkNote = defineNote<{ reasons: string[]; mailbox: string }>('junk', 'transaction')

export const junkConfigShape = {
  main: {
    /** `check.finding=value` rules that file the message in Junk. */
    rules: 'list=dmarc.disposition=quarantine,rspamd.action=add_header,rspamd.action=rewrite_subject',
    mailbox: 'string=Junk',
  },
} as const

export type JunkConfig = Infer<typeof junkConfigShape>

/**
 * Turns findings into a Junk filing (07 §4.1: findings → Inbox | Junk | quarantine | reject). A phase policy on
 * `data_post` that never decides: DMARC `quarantine` (RFC 9989 §8.3, "treat with suspicion") and Rspamd's soft actions
 * mark the transaction, and `junkClassify` files each local copy in the Junk mailbox.
 */
export const junkPolicy = definePolicyFor<SmtpHooks<MessageBody>>()<JunkConfig, 'data_post'>({
  name: 'junk',
  phases: ['data_post'],
  config: { file: 'junk.ini', schema: schema(junkConfigShape) },
  decide(ctx, findings) {
    const reasons: string[] = []
    for (const rule of ctx.config.main.rules) {
      const m = /^([^.=]+)\.([^=]+)=(.*)$/.exec(rule)
      if (!m) continue
      const [, check, key, want] = m as unknown as [string, string, string, string]
      const got = findings.of(check)?.[key]
      const values = Array.isArray(got) ? got : [got]
      if (values.some((x) => String(x) === want)) reasons.push(rule)
    }
    if (reasons.length) ctx.txn.notes.set(junkNote, { reasons, mailbox: ctx.config.main.mailbox })
  },
})

/** The delivery step's classify hook: a message marked Junk goes to that mailbox (07 §4.2). */
export const junkClassify = definePluginFor<DeliverHooks>()({
  name: 'junk_classify',
  hooks: {
    deliver_classify(ctx) {
      const note = ctx.delivery.item.notes[junkNote.name] as { reasons: string[]; mailbox: string } | undefined
      if (!note) return
      return quarantine(note.reasons.join(', '), note.mailbox)
    },
  },
})
