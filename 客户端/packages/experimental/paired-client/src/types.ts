/** Data shared with the authenticated owner. Credentials are returned only once. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PeerId } from '@deepseek-ai/dsh-typert-protocol'

export type PairId = Branded<'PairedClientGrant'>
export type DraftId = Branded<'PairedClientDraft'>
export interface PairedPrincipal { readonly kind: 'paired-browser'; readonly device: PairId }
export interface Rights { readonly view: boolean; readonly input: boolean }
export interface PairStatus extends Rights {
  readonly phase: 'none' | 'invited' | 'connected' | 'offline'
  readonly grant?: PairId
  readonly connection?: PeerId
  readonly expiresAt?: number
  readonly draft?: { readonly id: DraftId; readonly text: string }
}
export interface VisibleLine { readonly seq: number; readonly role: 'user' | 'assistant'; readonly text: string }
export interface Admission { readonly peer: import('@deepseek-ai/dsh-typert-protocol').PeerScope; readonly session: SessionId; readonly resume: string }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { 'paired-browser': PairedPrincipal }
}
