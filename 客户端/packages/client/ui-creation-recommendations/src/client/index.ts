/** Creator controls attach through the shared card's typed body slot. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-action-cards/client'
import { Creation } from './Creation.tsx'

const en = { create: 'Create page', undo: 'Undo', restore: 'Restore', pending: 'Working…', generating: 'Creating page…',
  installed: 'Installed', restart: 'Installed; restart required', failed: 'Could not confirm the change. Check Plugins before retrying.' }
const zh: Record<keyof typeof en, string> = { create: '创建页面', undo: '撤销', restore: '恢复', pending: '处理中…', generating: '正在创建页面…',
  installed: '已安装', restart: '已安装，需要重启', failed: '无法确认变更结果，请先检查插件页面再重试。' }
declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { creationRecommendations: keyof typeof en } }

/** Slots and localized copy; generation and installation remain Host-owned. */
export const inject = ['slots', 'locale']
/** @param ctx - browser owner; mounting a card never starts a Creator. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('creationRecommendations', { en, zh }))
  ctx.slots.inject('action.cards.body', () => ctx.slots.register({
    name: 'action.cards.body', key: 'create_personalized_page', locale: 'creationRecommendations',
  }, Creation))
}
