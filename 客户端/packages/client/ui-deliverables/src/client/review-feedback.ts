/** Session-addressed delivery of comments tied to a displayed artifact. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto'
import type { SessionFace } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PromptContentPart } from '@deepseek-ai/dsh-api-session-controller/types'
import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'

import type { ReviewArtifact } from '../types.ts'
export type { ReviewArtifact } from '../types.ts'

/** Build a localized user comment with exact Session and artifact coordinates.
 * @param artifact - reviewed source identity.
 * @param comment - user text.
 * @param t - owning feedback dictionary.
 * @returns model-visible text sent through the Session prompt.
 */
export function reviewFeedbackText(artifact: ReviewArtifact, comment: string, t: PropsLocale<'deliverables'>['t']): string {
  if (artifact.kind === 'plan') return t('feedback.planText', { ...artifact, comment, call: artifact.callId === undefined ? '' : t('feedback.planCall', { callId: artifact.callId }) })
  if (artifact.kind === 'diff') return t('feedback.diffText', { ...artifact, comment, seq: String(artifact.seq), turn: String(artifact.turn), index: String(artifact.index) })
  return t('feedback.screenshotText', { sessionId: artifact.sessionId, path: artifact.path, address: artifact.address, comment })
}

/**
 * Submit artifact feedback through the existing Session prompt queue.
 * @param session - retained Session whose review is open.
 * @param artifact - source artifact with its originating Session identity.
 * @param comment - user's review comment.
 * @param t - owning feedback dictionary.
 * @returns after the Host accepted the prompt; failure rejects so the caller can retain its draft.
 */
export async function sendReviewFeedback(session: Pick<SessionFace, 'sessionId' | 'prompt'>, artifact: ReviewArtifact, comment: string, t: PropsLocale<'deliverables'>['t']): Promise<void> {
  if (session.sessionId !== artifact.sessionId) throw new Error('review feedback source does not own the target Session')
  if (comment.trim() === '') throw new Error('review feedback comment is required')
  const content: PromptContentPart[] = []
  if (artifact.kind === 'screenshot') {
    const parsed = parseFileAddress(artifact.address)
    if (parsed?.scope !== 'session' || parsed.sessionId !== artifact.sessionId || parsed.path !== artifact.path) {
      throw new Error('review feedback screenshot resource does not match its source Session and path')
    }
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(artifact.mediaType)) {
      throw new Error('review feedback unsupported image type')
    }
    const mediaType = artifact.mediaType as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
    const name = artifact.path.split('/').at(-1)
    content.push({ type: 'image', mediaType, data: bytesToBase64(artifact.bytes), ...(name === undefined ? {} : { name }) })
  }
  content.push({ type: 'text', text: reviewFeedbackText(artifact, comment.trim(), t) })
  const result = await session.prompt(content, 'queue')
  if (!result.ok) throw new Error('review feedback prompt failed: ' + result.error.code + ': ' + result.error.message)
  if (result.value.accepted !== true) throw new Error('review feedback prompt was not accepted')
}
