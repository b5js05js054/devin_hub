/** Smart delegation settings preserve explicit model authorization. */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SubagentModelSelectionConfig from '../src/model-selection-settings.ts'

const primaryModel = { provider: 'test', model: 'primary' }
const lightweightModel = { provider: 'test', model: 'light' }
const smartRouting = { enabled: true, primaryModel, lightweightModel }

describe('smart subagent routing settings', () => {
  it.each([undefined, 'session', primaryModel] as const)('normalizes configured primary %j to session inheritance', async (configuredPrimary) => {
    const ctx = new Context()
    try {
      await ctx.plugin(SubagentModelSelectionConfig, {
        enabled: true, allowedModels: [lightweightModel],
        smartRouting: { enabled: true, lightweightModel, ...configuredPrimary === undefined ? {} : { primaryModel: configuredPrimary } },
      })
      expect(ctx.subagentModelSelection.current()).toEqual({
        enabled: true, allowedModels: [lightweightModel],
        smartRouting: { enabled: true, primaryModel: 'session', lightweightModel },
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('rejects a smart role outside the allowed model routes', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(SubagentModelSelectionConfig, {
        enabled: true, allowedModels: [primaryModel], smartRouting,
      })
      expect(() => ctx.subagentModelSelection.current()).toThrow('lightweightModel must be an allowed model route')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps the old preference unchanged when smart routing is disabled', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(SubagentModelSelectionConfig, { enabled: false, allowedModels: [] })
      expect(ctx.subagentModelSelection.current()).toEqual({ enabled: false, allowedModels: [] })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
