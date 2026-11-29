import { createHash } from 'node:crypto'
import type { ClientSettings } from './config.ts'
import { escapeXml as x } from './xml.ts'

/** A stable UUID from a name, so a downloaded profile replaces the earlier one instead of adding a second account. */
export function nameUuid(name: string): string {
  const h = createHash('sha256').update(name).digest()
  h[6] = ((h[6] as number) & 0x0f) | 0x80
  h[8] = ((h[8] as number) & 0x3f) | 0x80
  const hex = h.subarray(0, 16).toString('hex').toUpperCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

type PlistValue = string | number | boolean | readonly PlistValue[] | { readonly [k: string]: PlistValue }

function plist(v: PlistValue, indent: string): string {
  if (typeof v === 'string') return `${indent}<string>${x(v)}</string>`
  if (typeof v === 'number') return `${indent}<integer>${v}</integer>`
  if (typeof v === 'boolean') return `${indent}<${v}/>`
  const inner = `${indent}  `
  if (Array.isArray(v)) return [`${indent}<array>`, ...v.map((e) => plist(e, inner)), `${indent}</array>`].join('\n')
  const entries = Object.entries(v as { readonly [k: string]: PlistValue })
  return [
    `${indent}<dict>`,
    ...entries.flatMap(([k, e]) => [`${inner}<key>${x(k)}</key>`, plist(e, inner)]),
    `${indent}</dict>`,
  ].join('\n')
}

/**
 * An unsigned Apple configuration profile with one `com.apple.mail.managed` payload (Apple's Configuration Profile
 * Reference). iOS and macOS install it after a warning that it is unsigned; the password is asked for on install.
 * Null when there is no IMAP (or POP3) and submission endpoint to describe.
 */
export function mobileconfig(s: ClientSettings, email: string): string | null {
  const incoming = s.imap ?? s.pop3
  const outgoing = s.submission[0]
  if (!incoming || !outgoing) return null
  const domain = email.slice(email.lastIndexOf('@') + 1)
  const reverse = domain.split('.').reverse().join('.')
  const mail = {
    PayloadType: 'com.apple.mail.managed',
    PayloadVersion: 1,
    PayloadIdentifier: `${reverse}.mail.${nameUuid(`${email}/mail`)}`,
    PayloadUUID: nameUuid(`${email}/mail`),
    PayloadDisplayName: s.name || domain,
    EmailAccountDescription: s.name || domain,
    EmailAccountName: email,
    EmailAccountType: s.imap ? 'EmailTypeIMAP' : 'EmailTypePOP',
    EmailAddress: email,
    IncomingMailServerHostName: incoming.host,
    IncomingMailServerPortNumber: incoming.port,
    IncomingMailServerUseSSL: true,
    IncomingMailServerAuthentication: 'EmailAuthPassword',
    IncomingMailServerUsername: email,
    OutgoingMailServerHostName: outgoing.host,
    OutgoingMailServerPortNumber: outgoing.port,
    OutgoingMailServerUseSSL: true,
    OutgoingMailServerAuthentication: 'EmailAuthPassword',
    OutgoingMailServerUsername: email,
    OutgoingPasswordSameAsIncomingPassword: true,
    PreventMove: false,
    PreventAppSheet: false,
    SMIMEEnabled: false,
    allowMailDrop: true,
  }
  const profile = {
    PayloadContent: [mail],
    PayloadDisplayName: `${s.name || domain} mail (${email})`,
    PayloadIdentifier: `${reverse}.profile.${nameUuid(email)}`,
    PayloadRemovalDisallowed: false,
    PayloadType: 'Configuration',
    PayloadUUID: nameUuid(email),
    PayloadVersion: 1,
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    plist(profile, ''),
    '</plist>',
    '',
  ].join('\n')
}
