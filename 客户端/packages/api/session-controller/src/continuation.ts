/** Manual continuation eligibility over the complete Session log. */

import { brandNumber } from '@deepseek-ai/dsh-brand'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import type { ConversationContinuationState } from './types.ts'

const CONTINUABLE_FAILURES: ReadonlySet<string> = new Set([
  'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE', 'STREAM_CLOSED', 'INVALID_TOOL_ARGUMENTS',
])

const endingSchema = z.number().int().nonnegative().transform(brandNumber<SessionSeq>).nullable()
const stateSchema = z.object({ admitted: z.boolean(), failedAttempt: z.boolean(), ending: endingSchema })
const emptyState: ConversationContinuationState = { admitted: false, failedAttempt: false, ending: null }

/** An admitted human request or manual retry must fail in the last step. */
export const continuationProjectionDefinition = {
  key: 'conversationContinuation',
  stateVersion: 1,
  stateSchema,
  init: () => emptyState,
  apply: (state, event) => {
    switch (event.type) {
      case 'turn/start':
        return emptyState
      case 'step/start':
      case 'assistant/message':
        return state.failedAttempt ? { ...state, failedAttempt: false } : state
      case 'user/message':
        return !state.admitted && event.surfaceOp === 'append'
          && ((event.data.source.kind === 'user' && event.data.content.length > 0)
            || (event.data.source.kind === 'retry' && event.data.content.length === 0))
          ? { ...state, admitted: true } : state
      case 'assistant/attempt':
        return state.failedAttempt ? state : { ...state, failedAttempt: true }
      case 'turn/end': {
        const ending = event.data.reason.kind === 'error' && CONTINUABLE_FAILURES.has(event.data.reason.error.code)
          && state.admitted && state.failedAttempt ? event.seq : null
        return ending === null ? emptyState : { ...emptyState, ending }
      }
      default:
        return state
    }
  },
  wire: { viewSchema: endingSchema, view: state => state.ending },
} satisfies ProjectionDefinition<'conversationContinuation', ConversationContinuationState>
