/** Plan-owned eligibility for review comments on the displayed document. */
import type { ReviewArtifact } from '@deepseek-ai/dsh-client-ui-deliverables/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { parsePlanAddress, type PlanDocument, type SubmittedPlan } from './plan.ts'

/**
 * Resolve a displayed plan to its originating Session and resource.
 * @param address - logged plan or in-memory temporary review address.
 * @param plan - document actually displayed in the preview.
 * @param sessionId - Session bound to this preview.
 * @returns an eligible source, or undefined for a mismatched or malformed resource.
 */
export function planFeedbackSource(address: string, plan: PlanDocument | SubmittedPlan, sessionId: SessionId): Extract<ReviewArtifact, { kind: 'plan' }> | undefined {
  const target = parsePlanAddress(address)
  if (target !== undefined) {
    const origin = target.session.kind === 'session' ? target.session.sessionId : target.session.childSessionId
    if (origin !== sessionId || !('callId' in plan) || plan.callId !== target.callId) return undefined
    return { kind: 'plan', sessionId: origin, address, callId: target.callId, title: plan.title }
  }
  const match = new RegExp('^dsh-resource://plan-review/([^/?#]+)/([^/?#]+)$').exec(address)
  if (match === null) return undefined
  try {
    if (decodeURIComponent(match[1]!) !== sessionId || decodeURIComponent(match[2]!) === '') return undefined
  } catch (_error) {
    // A malformed saved resource cannot identify the temporary review's Session.
    return undefined
  }
  return { kind: 'plan', sessionId, address, title: plan.title }
}
