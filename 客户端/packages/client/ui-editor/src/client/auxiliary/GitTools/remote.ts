/** Session-bound confirmation callbacks for explicit IDE owner gestures. */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { GitReviewRequest } from '../../../host/types.ts'

/** Bind the review, accept and discard calls to the selected Session. */
export function gitReviewRemote(remote: ClientRemote, session: SessionId) {
  return {
    previewGit: async (request: GitReviewRequest, signal: AbortSignal) => {
      const result = await remote.ideGit.preview(session, request, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    confirmGit: async (id: string, signal: AbortSignal) => {
      const result = await remote.ideGit.confirm(session, id, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    cancelGit: async (id: string, signal: AbortSignal) => {
      const result = await remote.ideGit.cancelReview(session, id, signal)
      if (!result.ok) throw result.error
    },
  }
}

/** The narrow callback share used by the Git panel. */
export type GitReviewInjected = ReturnType<typeof gitReviewRemote>
