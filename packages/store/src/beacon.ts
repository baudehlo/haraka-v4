import type { ChangeBeacon } from './changes.ts'
import type { MailboxSet } from './notifier.ts'

/**
 * Whether a notifier delivers `beacon` to a subscriber of `set`. Notifiers know mailbox ids only, so `inboxes`,
 * `personal` and `subscribed` receive every beacon of the account and the session narrows them (delivery is
 * at-least-once anyway). Account-level beacons (`mailbox: null`) reach every set.
 */
export function beaconMatches(set: MailboxSet, beacon: ChangeBeacon): boolean {
  if (beacon.mailbox === null) return true
  switch (set.type) {
    case 'selected':
      return set.mailbox === beacon.mailbox
    case 'mailboxes':
    case 'subtree':
      return set.mailboxes.includes(beacon.mailbox)
    default:
      return true
  }
}
