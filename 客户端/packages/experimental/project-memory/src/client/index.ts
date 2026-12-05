/** Optional settings entry and its generated, owner-scoped Host Remote. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import memoryRemote from '@deepseek-ai/dsh-experimental-project-memory/remote'
import type { MemoryEntry } from '../types.ts'
import { Panel, type MemoryActions } from './Panel.tsx'
import { en, zh, type MemoryKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'settings.project-memory': MemoryKey }
  interface ResourceProtocolMap { 'project-memory': MemoryEntry[] }
}

/** Services available throughout the life of the Settings contribution. */
export const inject = ['locale', 'slots', 'remote', 'resources', 'uiWorkspace']

async function unwrap<T>(reply: Promise<RemoteResult<T>>): Promise<T> {
  const result = await reply
  if (!result.ok) throw result.error
  return result.value
}

function mount(ctx: Context): void {
  const ns = 'settings.project-memory'
  const remote = ctx.remote.projectMemory
  const t = ctx.locale.bind(ns)
  ctx.effect(() => ctx.locale.register(ns, { en, zh }), 'project memory dictionaries')
  ctx.resources.register({
    protocol: 'project-memory',
    async *open(address) {
      const workspace = decodeURIComponent(new URL(address).pathname.slice(1)) as WorkspaceId
      yield await remote.list(workspace)
    },
  })
  const actions: MemoryActions = {
    propose: (...args) => unwrap(remote.propose(...args)), correct: (...args) => unwrap(remote.correct(...args)),
    approve: (...args) => unwrap(remote.approve(...args)), remove: (...args) => unwrap(remote.erase(...args)),
    search: (...args) => unwrap(remote.search(...args)),
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'project-memory', order: 52, locale: ns, label: () => t('title'), inject: () => actions,
  }, Panel))
}

/**
 * Mount the package's own Remote and its Settings contributions together.
 * @param ctx - browser plugin scope.
 * @returns disposer for the UI and generated Remote namespace.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const release = await ctx.remote.$mount(memoryRemote)
  const fiber = ctx.inject(['remote.projectMemory', ...inject], mount)
  try { await fiber } catch (error) { await fiber.dispose(); await release(); throw error }
  return async () => { await fiber.dispose(); await release() }
}
