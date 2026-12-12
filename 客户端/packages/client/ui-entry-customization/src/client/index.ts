/** Browse plugins and prepare an unsent Creator draft from three navigation regions. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '../types.ts'
import { EntryMenu, type EntryInjected } from './EntryMenu.tsx'
import { en, zh } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { entryCustomization: keyof typeof en } }
/** Services used to prepare drafts; plugin navigation is optional. */
export const inject = ['slots', 'locale', 'uiWorkspace']
/** @param ctx - browser owner; its unload removes all menu contributions. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('entryCustomization', { en, zh }))
  const t = ctx.locale.bind('entryCustomization')
  const canBrowse = createSnapshotStore(false)
  ctx.inject(['pluginNavigation'], (scope) => {
    scope.effect(() => { canBrowse.set(true); return () => { canBrowse.set(false) } })
  })
  const regions = [ ['sidebar.panellist.actions', 'sidebar'], ['conversation.session.header.views.actions', 'conversation'],
    ['sidebar.right.tab.guide.actions', 'rightbar'] ] as const
  for (const [name, region] of regions) ctx.slots.inject(name, () => ctx.slots.register({
    name, id: 'entry-customization', locale: 'entryCustomization',
    inject: (): EntryInjected => ({ hooks: { canBrowse }, browse: () => { ctx.get('pluginNavigation')?.openList() },
      create: () => { ctx.uiWorkspace.startSession(undefined, { agentPreset: 'cordis', prompt: t(region), whenDraftExists: 'append' }) } }),
  }, EntryMenu))
}
