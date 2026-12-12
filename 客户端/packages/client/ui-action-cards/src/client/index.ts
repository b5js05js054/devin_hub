/** Optional action cards below completed answers, composed through kind-owned child slots. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-action-cards/remote'
import type { ActionBodyOwner } from './Card.tsx'
import { Tail, type ActionInjected } from './Tail.tsx'
export type { ActionBodyOwner } from './Card.tsx'

const en = { dismiss: 'Not now', pending: 'Working…', failed: 'The action result is unavailable. Check its state before retrying.' }
const zh: Record<keyof typeof en, string> = { dismiss: '暂不需要', pending: '处理中…', failed: '暂时无法确认操作结果。请检查状态后再重试。' }
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { actionCards: keyof typeof en }
  interface SlotMap { 'action.cards.body': { kind: 'keyed'; scope: 'session'; owner: ActionBodyOwner } }
}
function HiddenFence(): null { return null }
/** Required browser services; this plugin mounts its own generated action-card Remote. */
export const inject = ['slots', 'locale', 'remote']
/** @param ctx - browser owner; displaying or unfolding cards sends no model request. @returns generated Remote disposer. */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const contribution = await import('@deepseek-ai/dsh-client-ui-action-cards/remote')
  const unmount = await ctx.remote.$mount(contribution.default)
  ctx.effect(() => ctx.locale.register('actionCards', { en, zh }))
  ctx.inject(['remote.actionCards'], scope => {
    scope.slots.inject('conversation.chat.turnTail', () => scope.slots.register({
      name: 'conversation.chat.turnTail', id: 'action-cards', locale: 'actionCards',
      children: { 'action.cards.body': { kind: 'keyed', scope: 'session' } },
      inject: (sessionId): ActionInjected => ({ act: async (id, verb, payload) => {
        const result = await scope.remote.actionCards.act(sessionId, id, verb, payload)
        return result.ok ? result.value : undefined
      } }),
    }, Tail))
    scope.slots.inject('conversation.chat.markdown.fence', () => scope.slots.register({
      name: 'conversation.chat.markdown.fence', key: 'action-card', id: 'action-card-hidden',
    }, HiddenFence))
  })
  return unmount
}
