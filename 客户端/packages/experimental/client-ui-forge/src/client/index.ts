/** Optional Forge browser entry: its own Remote, resource provider and Session header registration. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import remote from '@deepseek-ai/dsh-experimental-client-ui-forge/remote'
import { ForgePanel } from './ForgePanel.tsx'
import { en, zh, type ForgeKey } from './locales.ts'
import { reviewResources } from './resource.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { forgePanel: ForgeKey }
}

/** Baseline Client services; the generated Forge namespace is mounted by this entry. */
export const inject = ['remote', 'slots', 'locale', 'resources']

/** @param ctx - current browser composition. @returns disposer withdrawing UI before the generated namespace. */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.forgePanel', 'slots', 'locale', 'resources'], (scope) => {
    scope.effect(() => scope.locale.register('forgePanel', { en, zh }), 'forge-panel: dictionaries')
    scope.effect(() => scope.resources.register(reviewResources(scope.remote.forgePanel)), 'forge-panel: review resources')
    scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
      name: 'conversation.session.header.utilities', id: 'forge-panel', order: -6, locale: 'forgePanel',
    }, ForgePanel))
  })
  try { await ui } catch (error) { await ui.dispose(); await unmount(); throw error }
  return async () => { await ui.dispose(); await unmount() }
}
