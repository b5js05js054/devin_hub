/** Host admission of official bundle recommendations; display alone never mutates a profile. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { enableRecommendation } from './enable.ts'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type {} from '@deepseek-ai/dsh-client-ui-action-cards'

declare module '@deepseek-ai/cordis' { interface Context { pluginRecommendations: PluginRecommendations } }

/** Own the official recommendation kind and its authorized profile mutations. */
export default class PluginRecommendations extends TypertRemoteService {
  static inject = ['actionCards', 'pluginManager']
  constructor(ctx: Context) { super(ctx, 'pluginRecommendations') }
  protected [Service.init](): void {
    const schema = z.object({ name: z.string().trim().min(1) })
    const operations = new Set<Promise<unknown>>()
    let closing = false
    const cards = this.ctx.actionCards
    cards.register({
      action: 'enable_official_plugin',
      validate: (details) => { const parsed = schema.safeParse(details); return parsed.success ? parsed.data : undefined },
      verbs: { enable: { global: true, writes: true } },
      act: (agent, proposal) => {
        if (closing) return Promise.resolve({ status: 'refused', reason: 'closing' })
        const previous = cards.view(agent.session).decisions[proposal.cardId]
        if (previous?.phase === 'enabled') return Promise.resolve({ status: 'settled', decision: previous })
        const name = schema.parse(proposal.details).name
        const operation = (async () => {
          const result = await enableRecommendation(name, undefined, this.ctx.pluginManager)
          const decision = { cardId: proposal.cardId, action: proposal.action, phase: result.phase, data: { ...result.data } }
          cards.record(agent, decision)
          return { status: 'settled' as const, decision }
        })()
        operations.add(operation)
        return operation.finally(() => { operations.delete(operation) })
      },
    })
    this.ctx.effect(() => async () => { closing = true; await Promise.allSettled(operations) }, 'recommendations: drain actions')
  }
}
