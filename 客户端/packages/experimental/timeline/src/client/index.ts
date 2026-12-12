/** Optional Timeline Sidebar and progress entry, driven only by the Session projection. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { TimelinePanel, en, zh } from './Panel.tsx'
export type {} from '../types.ts'

/** Browser services needed to contribute the Timeline tab. */
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']
/**
 * Register the optional Timeline tab; disabling it leaves durable plan and reports untouched.
 * @param ctx - browser composition with slot and Sidebar services.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('timeline', { en, zh }))
  const t = ctx.locale.bind('timeline')
  const id = '@deepseek-ai/dsh-timeline'
  ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind: 'timeline', title: () => t('title'),
    guide: [{ id: 'timeline', order: 300, title: () => t('title'), description: () => t('cost') }] }))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id, locale: 'timeline' }, TimelinePanel))
}
