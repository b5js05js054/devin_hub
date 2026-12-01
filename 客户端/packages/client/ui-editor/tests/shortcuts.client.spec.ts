import { Context } from '@deepseek-ai/cordis'
import { ShortcutRegistry } from '@deepseek-ai/dsh-client-shortcuts/src/client/registry.ts'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it } from 'vitest'
import { installIdeShortcuts } from '../src/client/shortcuts.ts'

// The production registry exercises default validation, target resolution and effect disposal.
describe('IDE application shortcuts', () => {
  it.each(['web', 'desktop'] as const)('registers %s defaults once and releases the mounted target and all commands', async (runtime) => {
    const ctx = new Context()
    const registry = new ShortcutRegistry(runtime, 'windows')
    const panelInfo = createSnapshotStore({ activePanelId: 'ide' })
    ctx.provide('shortcuts', registry as never)
    ctx.provide('layout', { panelInfo } as never)
    const plugin = ctx.plugin({ apply: (owner: Context) => {
      const bind = installIdeShortcuts(owner, ((key: string) => key) as never)
      const release = bind(command => ({ status: 'handled', run: () => { calls.push(command) } }))
      owner.effect(() => release)
    } })
    const calls: string[] = []
    await plugin.await()
    expect(registry.catalog.getSnapshot()).toHaveLength(5)
    registry.invoke('ide.save' as ShortcutCommandId, { region: 'editable', target: null, modal: null })
    expect(calls).toEqual(['save'])
    panelInfo.set({ activePanelId: 'other' })
    registry.invoke('ide.save' as ShortcutCommandId, { region: 'page', target: null, modal: null })
    expect(calls).toEqual(['save'])
    await plugin.dispose()
    expect(registry.catalog.getSnapshot()).toEqual([])
    await ctx.fiber.dispose()
  })
})
