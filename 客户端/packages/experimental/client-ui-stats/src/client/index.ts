/** Optional Statistics tab; all values derive from existing loaded Session events. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import type { StatsSnapshot } from './stats-contract.ts'
import { statsStepDefinition } from './stats-definition.ts'
import { EMPTY_STATS, statsViewDefinition } from './stats-snapshot-builder.ts'
import { StatsView, type StatsViewInjected } from './StatsView.tsx'

export type { StatsSnapshot, StatsStepMetrics, StatsTurnMetrics } from './stats-contract.ts'

/** Required services for view registration and read-only Session observation. */
export const inject = ['slots', 'sessions', 'uiConversation', 'locale']

/** @param ctx - Client plugin context owning every registration and per-binding source. */
export function apply(ctx: Context): void {
  const sources = new WeakMap<SessionBinding, ObservableSnapshot<StatsSnapshot>>()
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'Statistics dictionaries')
  ctx.uiConversation.events.register(statsStepDefinition)
  ctx.uiConversation.views.register(statsViewDefinition)
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view', id: 'stats', order: 40, locale: NS, label: () => t('view.stats'),
    inject: (sessionId: SessionId): StatsViewInjected => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) throw new Error(`Statistics Session "${sessionId}" is unavailable`)
      const target = ctx.uiConversation.binding(binding).target('stats')
      let source = sources.get(binding)
      if (source === undefined) {
        source = { getSnapshot: () => target.getSnapshot() ?? EMPTY_STATS, subscribe: listener => target.subscribe(listener) }
        sources.set(binding, source)
      }
      return {
        hooks: { stats: source },
        loadOlder: async () => { await binding.session.loadOlder() },
        retry: () => { void binding.session.loadOlder() },
      }
    },
  }, StatsView))
}
