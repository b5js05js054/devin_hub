/** Type-only artifact feedback Factory shared without loading feature implementations. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { DeliverablesKey } from './client/locales.ts'

/** One reviewed plan, changed-file comparison, or fully rendered screenshot. */
export type ReviewArtifact =
  | { readonly kind: 'plan'; readonly sessionId: SessionId; readonly address: string; readonly callId?: ToolCallId; readonly title: string }
  | { readonly kind: 'diff'; readonly sessionId: SessionId; readonly seq: number; readonly turn: number; readonly index: number; readonly path: string; readonly display: string }
  | { readonly kind: 'screenshot'; readonly sessionId: SessionId; readonly address: string; readonly path: string; readonly mediaType: string; readonly bytes: Uint8Array<ArrayBuffer> }

/** One review draft retained until the Host accepts it. */
export interface FeedbackDraft {
  artifact?: ReviewArtifact
  comment: string
  location: string
  phase: 'draft' | 'sending' | 'failed' | 'accepted'
  error?: string | undefined
  queued?: boolean
}

/** Session-qualified artifact keys prevent draft reuse across Sessions. */
export interface FeedbackState { byArtifact: Record<string, FeedbackDraft> }

/** Complete mutations for a review draft. */
export type FeedbackActions = {
  setComment: (draft: FeedbackState, key: string, artifact: ReviewArtifact, comment: string) => void
  setLocation: (draft: FeedbackState, key: string, artifact: ReviewArtifact, location: string) => void
  sending: (draft: FeedbackState, key: string) => void
  failed: (draft: FeedbackState, key: string, error: string) => void
  accepted: (draft: FeedbackState, key: string, queued: boolean) => void
}

/** Store declaration used by the feedback Factory. */
export type FeedbackStore = EngineStoreHandle<FeedbackState, FeedbackActions>

/** Submission callback injected by the owning registration. */
export interface ReviewFeedbackInjected {
  /**
   * Submit the comment to its originating Session.
   * @param artifact - reviewed source.
   * @param comment - user text.
   * @param location - optional location within the artifact.
   * @returns after Host acceptance; failures reject.
   */
  sendFeedback: (artifact: ReviewArtifact, comment: string, location: string) => Promise<void>
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Changed-files card, review tab, delivery card, and file-mention copy. */
    'deliverables': DeliverablesKey
  }
  interface SlotFactoryMap {
    /** Review comments submitted to the originating Session through its existing prompt queue. */
    'conversation.review.feedback': {
      scope: 'session'
      props: { artifact: ReviewArtifact; unavailable?: boolean }
      store: FeedbackStore
      inject: ReviewFeedbackInjected
      locale: 'deliverables'
    }
  }
}
