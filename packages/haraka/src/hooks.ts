import type { CoreHooks } from '@haraka/core'
import type { DeliverHooks } from '@haraka/deliver'
import type { ImipHooks } from '@haraka/groupware'
import type { ImapHooks } from '@haraka/imap'
import type { MimeBody, MimeNeeds } from '@haraka/message-index'
import type { OutboundHooks } from '@haraka/queue'
import type { SmtpHooks, SmtpNeeds } from '@haraka/smtp'
import type { StoreHooks } from '@haraka/store'

/**
 * Every hook a Haraka server fires, composed explicitly (decisions-needed #2). A name two maps define differently is
 * a compile error here. A third-party protocol package composes its own: `definePluginFor<HarakaHooks & MyHooks>()`.
 */
export interface HarakaHooks
  extends CoreHooks,
    SmtpHooks<MimeBody>,
    ImapHooks,
    StoreHooks,
    DeliverHooks,
    OutboundHooks,
    ImipHooks {}

/** What a check may declare in `needs`. */
export interface HarakaNeeds extends SmtpNeeds<MimeBody>, MimeNeeds {}
