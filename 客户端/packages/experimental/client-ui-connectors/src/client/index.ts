/** Optional Connectors tab; catalog display never installs a connector or starts authorization. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import remote from '@deepseek-ai/dsh-experimental-client-ui-connectors/remote'
import managerRemote from '@deepseek-ai/dsh-mcp-manager/remote'
import { ConnectorsController } from './controller.ts'
import { ConnectorsTab } from './ConnectorsTab.tsx'
import { en, zh } from './locales.ts'
/** Services required before mounting this package's generated Remote. */
export const inject = ['remote', 'slots', 'locale', 'remote.pluginManager']
/** @param ctx - browser plugin context. @returns disposer that ends observation before withdrawing its own Remote methods. */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmountManager = await ctx.remote.$mount(managerRemote)
  try {
    const dispose = await mountConnectors(ctx)
    return async () => { await dispose(); await unmountManager() }
  } catch (error) {
    await unmountManager()
    throw error
  }
}

async function mountConnectors(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  try {
    const consumer = ctx.inject(['remote.connectors', 'remote.mcpManager'], mountPage)
    await consumer
    return async () => { await consumer.dispose(); await unmount() }
  } catch (error) {
    await unmount()
    throw error
  }
}

function mountPage(ctx: Context): () => Promise<void> {
  ctx.effect(() => ctx.locale.register('connectors', { en, zh }))
  const controller = new ConnectorsController(ctx)
  const stop = ctx.slots.inject('plugins.tab', () => ctx.slots.register({ name: 'plugins.tab', id: 'connectors', locale: 'connectors', label: () => ctx.locale.bind('connectors')('title'), inject: () => controller.face() }, ConnectorsTab))
  const off = ctx.remote.$on('plugin-manager/changed', () => { void controller.load() })
  return async () => { off(); stop(); await controller.dispose() }
}
