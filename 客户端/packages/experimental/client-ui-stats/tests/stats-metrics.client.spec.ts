/** Statistics are derived by the production conversation assembler, including replayed packed streams. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { ConversationEventRegistry, ConversationNodeAssembler, ConversationViewRegistry } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { statsStepDefinition } from '../src/client/stats-definition.ts'
import { statsViewDefinition } from '../src/client/stats-snapshot-builder.ts'

import { events } from './fixtures/events.ts'

it('keeps final token counts but leaves start-dependent columns unknown when a loaded window begins mid-step', async () => {
  const ctx = new Context()
  try {
    const definitions = new ConversationEventRegistry(ctx)
    const views = new ConversationViewRegistry(ctx)
    definitions.register(statsStepDefinition)
    views.register(statsViewDefinition)
    const assembler = new ConversationNodeAssembler(definitions, views)
    assembler.replaceWindow(events.slice(2).map(event => ({ type: 'event', event })), true)
    assembler.activateTarget('stats')
    expect(assembler.get('stats')?.turns[0]?.steps[0]).toMatchObject({ context: 500, output: 80, ttft: null, model: null, wall: null, tps: 100 })
  } finally { await ctx.fiber.dispose() }
})

it('groups the loaded step under its turn and derives disjoint token counts, timing and parallel tool wall time', async () => {
  const ctx = new Context()
  try {
    const definitions = new ConversationEventRegistry(ctx)
    const views = new ConversationViewRegistry(ctx)
    definitions.register(statsStepDefinition)
    views.register(statsViewDefinition)
    const assembler = new ConversationNodeAssembler(definitions, views)
    assembler.replaceWindow(events.map(event => ({ type: 'event', event })), false)
    assembler.activateTarget('stats')
    expect(assembler.get('stats')).toMatchObject({
      stepCount: 1, turns: [{ turn: 1, context: 500, output: 80, cacheHit: 0.6, ttft: 200, model: 1000, tool: 800, tps: 100,
        steps: [{ turn: 1, step: 1, context: 500, cacheRead: 300, cacheWrite: 100, output: 80, ttft: 200, model: 1000, tool: 800, toolWall: 500, tps: 100, wall: 1500, running: false }],
      }],
    })
  } finally { await ctx.fiber.dispose() }
})

