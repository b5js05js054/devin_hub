/** Boot an owned YAML through the application's root Include, then reconcile real overlays. */
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { boot, reconcileProfilePatches } from '@deepseek-ai/dsh-app-boot'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import AgentPresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import PluginInventoryGateway from '../src/index.ts'

const file = fileURLToPath(new URL('./fixtures/effective-configuration/cordis.yml', import.meta.url))

function notes(ctx: Context, config: { apiKey: string }): void {
  ctx.tools.register({
    name: 'read_notes', description: config.apiKey,
    parameters: { type: 'object', properties: {} }, output: { schema: { type: 'string' }, render: () => [] },
    execute: async () => '',
  })
}

it('reads deployed defaults, tools, disabled entries and preset rows, then reflects a Loader reload', async () => {
  const ctx = await boot('configuration-status-test', file, [], ctx => {
    Object.assign(ctx.loader.builtins, {
      inventory: PluginInventoryGateway, defaults: AgentDefaultModel, tools: ToolRuntime,
      prompts: SystemPrompt, notes: { inject: ['tools'], apply: notes }, extra: () => {},
      projection: SessionProjectionRegistry, presets: AgentPresetRegistry, preset: AgentPreset,
    })
  })
  onTestFinished(() => ctx.fiber.dispose())
  const read = () => (ctx.get('pluginInventory') as PluginInventoryGateway).status(null, new AbortController().signal)
  const before = await read()
  expect(before.model).toEqual({ provider: 'local-engine', model: 'owl-small', source: 'deployment', availability: 'catalog-unavailable' })
  expect(before.tools).toEqual({ source: 'global', names: ['read_notes'], hidden: [] })
  expect(before.plugins?.global).toEqual(expect.arrayContaining([
    expect.objectContaining({ moduleName: 'cordis:notes', enabled: true, fiberPhase: 'active' }),
    expect.objectContaining({ moduleName: 'cordis:extra', enabled: false, fiberPhase: null }),
    expect.objectContaining({ moduleName: null, enabled: false }),
  ]))
  expect(before.plugins?.preset).toMatchObject({ id: 'reviewer', source: 'default', state: 'configured',
    rows: [expect.objectContaining({ moduleName: 'cordis:extra', enabled: false, fiberPhase: null })],
  })
  expect(JSON.stringify(before)).not.toContain('TEST-ONLY-SECRET')

  await reconcileProfilePatches(ctx, [
    { id: 'defaults', config: { provider: 'replacement', model: 'owl-large', reasoningEffort: 'high' } },
    { id: 'notes', disabled: true }, { id: 'optional-notes', disabled: false },
  ], 'configuration-status-test')
  const after = await read()
  expect(after.model).toMatchObject({ provider: 'replacement', model: 'owl-large', effort: 'high', effortSource: 'deployment' })
  expect(after.tools?.names).toEqual([])
  expect(after.plugins?.global).toEqual(expect.arrayContaining([
    expect.objectContaining({ moduleName: 'cordis:notes', enabled: false, fiberPhase: null }),
    expect.objectContaining({ moduleName: 'cordis:extra', enabled: true, fiberPhase: 'active' }),
  ]))
  expect(JSON.stringify(after)).not.toContain('TEST-ONLY-SECRET')
})
