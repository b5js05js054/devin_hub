/** Successful conversation models eligible to summarize this session after a turn-limit rejection. */

import { lastAssistantStreamChunk } from '@deepseek-ai/dsh-llm'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

const stateSchema = z.object({
  inheritedEventCount: z.number().int().nonnegative(),
  providers: z.array(z.object({ provider: z.string(), latest: z.string(), previous: z.string().nullable() })),
})

type SummaryRoutes = z.infer<typeof stateSchema>

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    /** The last two distinct models per provider to reply in this session's own history. */
    compactionSummaryRoutes: SummaryRoutes
  }
}

/** Two models per provider suffice to find the most recent reply from a model other than the rejected one. */
export const summaryRoutesProjection: ProjectionDefinition<'compactionSummaryRoutes'> = {
  key: 'compactionSummaryRoutes',
  stateVersion: 1,
  stateSchema,
  init: (_header, inheritedEventCount) => ({ inheritedEventCount, providers: [] }),
  apply(state, event) {
    if (event.type !== 'assistant/message' || event.seq < state.inheritedEventCount
      || event.data.interrupted === true || event.data.message.content.length === 0) return state
    const finish = lastAssistantStreamChunk(event.data.stream, 'finish')?.reason
    if (finish !== undefined && finish.kind !== 'stop' && finish.kind !== 'tool-calls') return state
    const { provider, model } = event.data.message.source
    const existing = state.providers.find(row => row.provider === provider)
    if (existing?.latest === model) return state
    const entry = { provider, latest: model, previous: existing?.latest ?? null }
    return {
      ...state,
      providers: existing === undefined
        ? [...state.providers, entry]
        : state.providers.map(row => row === existing ? entry : row),
    }
  },
}

/**
 * Find the newest successful alternative in the rejected model's provider.
 * @param state - projected conversation replies for this session.
 * @param provider - rejected summary provider.
 * @param model - rejected summary model.
 * @returns a different model from the same provider when one has replied here.
 */
export function previousSummaryModel(state: SummaryRoutes | undefined, provider: string, model: string): string | undefined {
  const entry = state?.providers.find(row => row.provider === provider)
  return entry?.latest === model ? entry.previous ?? undefined : entry?.latest
}
