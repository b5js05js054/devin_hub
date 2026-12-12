/**
 * Pure client-safe subagent projection vocabulary.
 *
 * @module @deepseek-ai/dsh-subagent/projection-types
 */

import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'

/** One current direct-child discovery row materialized from parent facts. */
export type SubagentCatalogEntry =
  & {
    readonly id: SessionId
    /** Sibling-unique short name; absent on historical catalog records. */
    readonly name?: string
    readonly createdAt: number
  }
  & (
    | { readonly mode: 'one-shot'; readonly label?: string }
    | { readonly mode: 'external'; readonly label?: string }
    | { readonly mode: 'continuable'; readonly label: string }
    | { readonly mode: 'unknown'; readonly label?: string }
  )

/** Root-owned totals for budgeted model requests in a local Agent tree. */
export interface SubagentBudgetAccount {
  /** Wall clock at the first budgeted operation, in Unix milliseconds. */
  readonly startedAt: number
  /** Requests admitted at the model stream, including interrupted attempts. */
  readonly requests: number
  /** Sum of the exact totals reported by adapters. */
  readonly knownTokens: number
  /** Settled or interrupted requests with no exact provider total. */
  readonly unknownRequests: number
  /** Admitted requests awaiting settlement. */
  readonly pendingRequests: number
  /** Combined context windows reserved by active streams. */
  readonly reservedTokens: number
}

/** Durable active-turn timing for one descriptor-backed child session. */
export interface SubagentTimingProjection {
  /** Milliseconds accumulated across completed turns after the child's own descriptor. */
  settledMs: number
  /** Same-cut bounds of the currently open turn, when one has not reached `turn/end`. */
  active?: {
    /** Start of the open turn. */
    since: number
    /** Latest event time folded into this projection cut. */
    through: number
  }
  /**
   * Whether the latest closed turn after the child's own descriptor completed
   * normally; absent while a turn is open or before one closes.
   */
  lastTurnCompleted?: boolean
  /** Latest settled turn state; absent while active or before the first closed turn. */
  lastTurnOutcome?: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'stopped'
}

/**
 * Durable identity of one descriptor-backed subagent session: lifecycle mode
 * plus creation label, folded last-wins from `subagent/descriptor` events.
 * Label strength follows the descriptor schema: a continuable child always
 * carries one, a one-shot child may omit it.
 */
export type SubagentIdentityProjection =
  | {
    /** A terminal one-shot child. */
    mode: 'one-shot'
    /** Optional durable creation label from the child's descriptor. */
    label?: string
    /**
     * Seq of the `subagent/descriptor` event this identity was folded from.
     * `session.isOwnSeq(seq)` proves the identity comes from the child's
     * OWN log suffix — where a descriptor is immutable once appended — and
     * not from a fork seed's replayed ancestor descriptor.
     */
    seq: SessionSeq
  }
  | {
    /** A resumable conversation. */
    mode: 'continuable'
    /** Durable creation label from the child's descriptor. */
    label: string
    /** Seq of the folded descriptor event; see the one-shot arm for the own-suffix proof. */
    seq: SessionSeq
  }

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Root account and most recent budget refusal, or null before this root spends budget. */
    subagentBudget: (SubagentBudgetAccount & { readonly lastReason?: string | undefined }) | null
    /** Direct children in parent catalog event order, excluding fork-inherited facts. */
    subagentCatalog: SubagentCatalogEntry[]
    /** Active-turn duration and latest closed-turn completion for a descriptor-backed subagent session. */
    subagentTiming: SubagentTimingProjection
    /**
     * Identity of a descriptor-backed subagent session. `null` ⟺ no valid
     * descriptor (missing, malformed, or unrecognized-version — deliberately
     * undistinguished). The sentinel is deliberately serializable: a
     * value pushed over JSON transports must survive `JSON.stringify`
     * losslessly, where an `undefined` field would be dropped and a stale
     * identity would survive on the receiving side. The entry itself stays
     * non-optional.
     */
    subagent: SubagentIdentityProjection | null
  }
}
