import type { CertStore, Cancellable } from '@haraka/core'
import type { HttpMount } from 'haraka'

export interface Certificate {
  readonly names: readonly string[]
  readonly notAfter: string
  readonly issuer: string
  readonly source: 'acme' | 'file'
}

export interface AcmeOrder {
  readonly id: string
  readonly names: readonly string[]
  readonly status: 'pending' | 'ready' | 'valid' | 'invalid'
  readonly error?: string
  readonly createdAt: string
}

/** What the onboard routes and service need from the ACME client (`src/acme`). */
export interface AcmeManagerLike {
  readonly responder: HttpMount
  readonly certStore: CertStore
  order(names: readonly string[], signal?: Cancellable): Promise<AcmeOrder>
  getOrder(id: string): AcmeOrder | null
  orders(): readonly AcmeOrder[]
  certificates(): Promise<readonly Certificate[]>
  start(): Promise<void>
  stop(): Promise<void>
}
