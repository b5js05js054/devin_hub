/** JSON requests and views for owner-managed, process-local LiveShare grants. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IdentityTriple } from '@deepseek-ai/dsh-experimental-liveshare-protocol'

/** Unpredictable identifier of a process-local share; an id alone grants nothing. */
export type ShareId = Branded<'liveshare-share-id'>

/** Independent grants: writing and forking never imply reading. */
export interface SharePermissions {
  readonly read: boolean
  /** Queue/cancel conversation input only; no filesystem, shell or owner credential access. */
  readonly write: boolean
  /** Create an actor-owned, tool-denied child; never grants writing the source. */
  readonly fork: boolean
}

/** Publish exactly one existing ordinary Session; no external share is posted. */
export interface CreateShareRequest { readonly sessionId: SessionId }

/** Replace one actor's permissions atomically. A prior reader remains invalid after replacement. */
export interface GrantShareRequest {
  readonly shareId: ShareId
  readonly actor: IdentityTriple
  readonly permissions: SharePermissions
}

/** Idempotent actor-owned fork at the latest completed source turn. */
export interface ForkShareRequest {
  readonly sessionId: SessionId
  /** Stable caller intent; retries with this id return the same committed child. */
  readonly operationId: string
}

/** Revoke one actor, or stop the complete share when actor is absent. */
export interface RevokeShareRequest { readonly shareId: ShareId; readonly actor?: IdentityTriple }

/** Owner view, never containing a Host token or provider credential. */
export interface ShareView { readonly shareId: ShareId; readonly sessionId: SessionId }

/** Fixed identity of a reader admitted by the transport's authenticated actor. */
export interface ShareViewerPrincipal {
  readonly kind: 'share-viewer'
  readonly shareId: ShareId
  readonly actor: IdentityTriple
  readonly generation: number
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { 'share-viewer': ShareViewerPrincipal }
}
