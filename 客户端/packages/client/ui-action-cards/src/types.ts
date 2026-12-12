/** JSON records shared by the action-card Host and browser halves. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type {} from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-projection/types'

/** Identity of the Assistant message offering a card within its Session. */
export type ActionCardId = Branded<'ActionCardId'>
/** Kind-owned JSON fields validated before every action. */
export type ActionCardFields = Readonly<Record<string, JsonValue>>
/** First valid proposal in a root Session's non-interrupted answer for one turn. */
export interface ActionCardProposal {
  readonly cardId: ActionCardId
  readonly turn: number
  readonly action: string
  readonly title: string
  readonly brief: string
  readonly details: ActionCardFields
}
/** Whole latest receipt; display state, never a command or an authorization grant. */
export interface ActionCardDecision {
  readonly cardId: ActionCardId
  readonly action: string
  readonly phase: string
  readonly data?: ActionCardFields
}
/** Reconnect-safe proposal and receipt projection. */
export interface ActionCardView {
  readonly proposals: Readonly<Record<string, ActionCardProposal>>
  readonly decisions: Readonly<Record<string, ActionCardDecision>>
}
/** Explicit action outcome; unknown outcomes must be reconciled rather than retried automatically. */
export type ActionCardResult =
  | { readonly status: 'accepted' }
  | { readonly status: 'settled'; readonly decision: ActionCardDecision }
  | { readonly status: 'refused' | 'unconfirmed'; readonly reason: string }

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Whole action-card receipt from an explicit user gesture or its owned background task; no model content. */
    'action-cards/decision': ActionCardDecision
  }
}
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap { actionCards: ActionCardView }
}
