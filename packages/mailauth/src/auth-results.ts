import os from 'node:os'
import { definePolicyFor, type MessageBody } from '@haraka/core'
import { type Infer, schema } from '@haraka/config'
import type { SmtpHooks } from '@haraka/smtp'
import { verificationsOf } from './verify.ts'

export const authResultsConfigShape = {
  main: {
    /** RFC 8601 authserv-id; the OS host name when unset. */
    authserv_id: 'host?',
    /** Add a Received-SPF field (RFC 7208 §9.1) next to Authentication-Results. */
    received_spf: 'bool=true',
  },
} as const

export type AuthResultsConfig = Infer<typeof authResultsConfigShape>

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const oneLine = (s: string) => s.replace(/\s*\r?\n\s*/g, ' ').trim()

/**
 * Writes one Authentication-Results field (RFC 8601) from the SPF, DKIM, ARC and DMARC results of the transaction,
 * after every check of `data_post` ran. It is a phase policy that never decides. Fields that already carry this
 * authserv-id are removed first (RFC 8601 §5), so a sender cannot forge our verdict.
 */
export const authResultsPolicy = definePolicyFor<SmtpHooks<MessageBody>>()<AuthResultsConfig, 'data_post'>({
  name: 'auth_results',
  phases: ['data_post'],
  config: { file: 'auth_results.ini', schema: schema(authResultsConfigShape) },
  async decide(ctx) {
    const id = ctx.config.main.authserv_id ?? os.hostname()
    const v = verificationsOf(ctx.txn)
    const parts: string[] = []
    const [spf, dkim, arc, dmarc] = await Promise.all([v.spf, v.dkim, v.arc, v.dmarc])
    for (const r of dkim?.results ?? []) parts.push(oneLine(r.info))
    if (spf) parts.push(oneLine(spf.info))
    if (arc?.info) parts.push(oneLine(arc.info))
    const dmarcResult = dmarc?.result
    if (dmarcResult) parts.push(oneLine(dmarcResult.info))
    else if (dmarc) parts.push(`dmarc=permerror (${dmarc.reason ?? 'not evaluated'})`)
    ctx.headers.remove('Authentication-Results', new RegExp(`^\\s*${escapeRegExp(id)}\\s*;`, 'i'))
    if (spf && ctx.config.main.received_spf) {
      ctx.headers.remove('Received-SPF')
      ctx.headers.prepend('Received-SPF', oneLine(spf.header.replace(/^Received-SPF:\s*/i, '')))
    }
    ctx.headers.prepend('Authentication-Results', `${id};${parts.length ? `\r\n\t${parts.join(';\r\n\t')}` : ' none'}`)
  },
})
