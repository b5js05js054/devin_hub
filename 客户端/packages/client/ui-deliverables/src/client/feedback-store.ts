/** Per-session, per-artifact review drafts and submission state. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { ReviewArtifact } from '../types.ts'

import type { FeedbackDraft, FeedbackState, FeedbackActions } from '../types.ts'
export type { FeedbackDraft, FeedbackState, FeedbackStore } from '../types.ts'

function current(draft: FeedbackState, key: string): FeedbackDraft {
  return draft.byArtifact[key] ?? { comment: '', location: '', phase: 'draft' }
}

/**
 * Create review drafts that survive component remounts in the owning scope.
 * @returns a declaration for the feedback Factory registration.
 */
export function createFeedbackStore(): EngineStoreHandle<FeedbackState, FeedbackActions> {
  return defineStore({
    init: (): FeedbackState => ({ byArtifact: {} }),
    actions: {
      setComment: (state, key, artifact, comment) => { state.byArtifact[key] = { ...current(state, key), artifact: state.byArtifact[key]?.artifact ?? artifact, comment, phase: 'draft', error: undefined } },
      setLocation: (state, key, artifact, location) => { state.byArtifact[key] = { ...current(state, key), artifact: state.byArtifact[key]?.artifact ?? artifact, location, phase: 'draft', error: undefined } },
      sending: (state, key) => { state.byArtifact[key] = { ...current(state, key), phase: 'sending', error: undefined } },
      failed: (state, key, error) => { state.byArtifact[key] = { ...current(state, key), phase: 'failed', error } },
      accepted: (state, key, queued) => { state.byArtifact[key] = { comment: '', location: '', phase: 'accepted', queued } },
    },
  })
}

/**
 * Name one reviewed artifact within its originating Session.
 * @param artifact - source identity, independent of the currently selected Session.
 * @returns an unambiguous draft key.
 */
export function feedbackKey(artifact: ReviewArtifact): string {
  const identity = artifact.kind === 'plan' ? artifact.address : artifact.kind === 'diff' ? [artifact.seq, artifact.index, artifact.path] : artifact.address
  return JSON.stringify([artifact.sessionId, artifact.kind, identity])
}
