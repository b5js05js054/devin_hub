/** Definition-owned incremental step evidence for the Statistics target. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StatsStepState, StatsViewNode } from './stats-contract.ts'
import { foldStep, stepMetrics } from './stats-fold.ts'

/** One measured step; partial windows preserve counts but never invent a start timestamp. */
export const statsStepDefinition: ConversationNodeDefinition<StatsStepState> = {
  kind: 'stats-step', target: 'stats',
  match: event => {
    switch (event.type) {
      case 'step/start': return { id: `${event.data.turn}:${event.data.step}`, role: 'start' }
      case 'step/end':
      case 'assistant/live-chunk':
      case 'assistant/attempt':
      case 'assistant/message':
      case 'tool/call':
      case 'tool/result': return { id: `${event.data.turn}:${event.data.step}`, role: 'update' }
      default: return null
    }
  },
  start: (_context, match) => {
    const state = foldStep(undefined, match.event)
    if (state === undefined) throw new Error('stats-step: unsupported start event')
    return state
  },
  update: (context, match) => foldStep(context.state, match.event) ?? context.state,
  publication: match => match.event.type === 'assistant/live-chunk' ? 'none' : 'immediate',
  buildViewNode: context => {
    let state = context.state
    if (state === undefined) for (const match of context.matches) state = foldStep(state, match.event)
    if (state === undefined) return null
    return { key: context.key, kind: context.kind, id: context.id, target: 'stats', data: stepMetrics(state) } satisfies StatsViewNode
  },
}
