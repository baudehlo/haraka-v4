import { type Infer, type Shape, schema } from '@haraka/config/schema'

/** `ban.ini`. Durations are milliseconds once validated. */
export const banConfigShape = {
  main: {
    enabled: 'bool=true',
    /** Failures from one IP (IPv6: one /64) counted over this window. */
    ip_window: 'duration=10m',
    ip_threshold: { type: 'int', default: 10, min: 1 },
    /** The first ban; each repeat offence within `repeat_window` doubles it, up to `max_ban`. */
    ban_duration: 'duration=15m',
    max_ban: 'duration=24h',
    repeat_window: 'duration=24h',
    account_window: 'duration=1h',
    account_threshold: { type: 'int', default: 30, min: 1 },
    account_lock: 'duration=15m',
    /** Never banned. */
    allowlist: 'list<cidr>=127.0.0.0/8,::1',
    /** Namespaces the keys when several deployments share one Redis. */
    key_prefix: 'string=ban:',
  },
} as const satisfies Shape

export type BanConfig = Infer<typeof banConfigShape>

export const banConfigSchema = schema(banConfigShape)

export const banConfigDefaults: BanConfig = (banConfigSchema['~standard'].validate({}) as { value: BanConfig }).value
