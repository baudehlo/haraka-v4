import type { Infer, Shape } from '@haraka/config/schema'

/** `jmap.ini`. Limits are the RFC 8620 §2 core capability values. */
export const jmapConfigShape = {
  main: {
    /** Absolute base URL clients reach (`https://mail.example.com`); empty = taken from each request. */
    public_url: 'string=',
    /** Hostname for generated Message-IDs. */
    hostname: 'string=localhost',
    /** Allow credentials over plain http (development only). */
    allow_insecure: 'bool=false',
  },
  limits: {
    /** maxSizeUpload: the largest blob upload. */
    max_size_upload: 'bytes=50MB',
    /** maxConcurrentUpload per account. */
    max_concurrent_upload: 'int=4',
    /** maxSizeRequest: the largest API request body. */
    max_size_request: 'bytes=10MB',
    /** maxConcurrentRequests per account. */
    max_concurrent_requests: 'int=4',
    /** maxCallsInRequest: method calls per request. */
    max_calls_in_request: 'int=32',
    /** maxObjectsInGet: ids per /get. */
    max_objects_in_get: 'int=500',
    /** maxObjectsInSet: creates, updates and destroys per /set. */
    max_objects_in_set: 'int=500',
    /** Idle accounts are dropped from memory after this. */
    account_idle: 'duration=10m',
  },
  /** draft-ietf-jmap-calendars-35; needs the groupware service. */
  calendars: {
    /** Offer the JMAP calendars capability. */
    enabled: 'bool=true',
  },
  push: {
    /** Seconds between EventSource pings the server sends when the client asks for none. */
    max_ping: 'int=300',
    /** PushSubscription lifetime cap (RFC 8620 §7.2). */
    max_subscription_age: 'duration=7d',
    /** VAPID (RFC 8292, RFC 9749) P-256 key pair, base64url raw. Empty = a new pair at every start. */
    vapid_public_key: 'string=',
    /** The private half of the VAPID key pair. */
    vapid_private_key: 'secret?',
    /** VAPID `sub` claim: a `mailto:` or `https:` contact for push services. */
    vapid_subject: 'string=mailto:postmaster@localhost',
    /** Push endpoints over plain http (tests and private push services only). */
    allow_http_push: 'bool=false',
    /** CIDRs a push endpoint may resolve to although not public (a private push relay); empty: public addresses only. */
    allow: 'list=',
  },
} as const satisfies Shape

export type JmapConfig = Infer<typeof jmapConfigShape>
