/** Core's lane for a recipient routed like a relayed one: the `get_mx` of plugins that own no lane, then DNS. */
export const OUTBOUND_LANE = 'outbound'

/**
 * Not registered, so no plugin can name it: the queue step puts the recipients of a share that failed after another
 * share took the message here, with the reason as the key, and outbound bounces them.
 */
export const BOUNCE_LANE = 'bounce'

/** A recipient without a lane, or in the `outbound` lane, is routed by `get_mx` of plugins that own no lane, then DNS. */
export const routedByDns = (lane: string | undefined): boolean => lane === undefined || lane === OUTBOUND_LANE
