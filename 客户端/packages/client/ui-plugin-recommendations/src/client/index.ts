/** Official recommendation controls attach to the shared card's typed body slot. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-action-cards/client'
import { Recommendation } from './Recommendation.tsx'

const en = { enable: 'Enable plugin', pending: 'Enabling…', enabled: 'Enabled', restart: 'Enabled after restart',
  failed: 'Could not confirm plugin activation. Check Plugins before retrying.' }
const zh: Record<keyof typeof en, string> = { enable: '启用插件', pending: '正在启用…', enabled: '已启用', restart: '重启后启用',
  failed: '无法确认插件启用结果，请先检查插件页面再重试。' }
declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { pluginRecommendations: keyof typeof en } }

/** Slots and localized copy; all profile commands stay card-bound. */
export const inject = ['slots', 'locale']
/** @param ctx - browser owner; disposing it removes the kind controls. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('pluginRecommendations', { en, zh }))
  ctx.slots.inject('action.cards.body', () => ctx.slots.register({
    name: 'action.cards.body', key: 'enable_official_plugin', locale: 'pluginRecommendations',
  }, Recommendation))
}
