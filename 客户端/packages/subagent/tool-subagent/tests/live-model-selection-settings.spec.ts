/** Live route authorization and independent child defaults. */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import SubagentModelSelectionConfig from '../src/model-selection-settings.ts'

describe('live child model settings', () => {
  it('reports invalid enabled authorization without consulting disabled routes', async () => {
    const ctx = new Context()
    try {
      const config = await liveConfig(ctx, SubagentModelSelectionConfig)
      const settings = ctx.subagentModelSelection as SubagentModelSelectionConfig
      await config.update({ enabled: true, allowedModels: [] })
      expect(() => settings.allowedRoutes()).toThrow(expect.objectContaining({ code: 'INVALID_MODEL_SELECTION_SETTINGS' }))
      await config.update({ enabled: true, allowedModels: [
        { provider: 'alpha', model: 'repeat' }, { provider: 'alpha', model: 'repeat' },
      ] })
      expect(() => settings.allowedRoutes()).toThrow(expect.objectContaining({ code: 'INVALID_MODEL_SELECTION_SETTINGS' }))
      await config.update({ enabled: false })
      expect(settings.allowedRoutes()).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('samples allowed routes and independent defaults again after a user edit', async () => {
    const ctx = new Context()
    try {
      const config = await liveConfig(ctx, SubagentModelSelectionConfig)
      const settings = ctx.subagentModelSelection as SubagentModelSelectionConfig
      expect(settings.allowedRoutes()).toBeUndefined()
      expect(settings.defaultRoute()).toBeUndefined()
      await config.update({ enabled: true, allowedModels: [{ provider: 'alpha', model: 'small' }],
        defaultModel: { provider: 'beta', model: 'default' } })
      expect(settings.allowedRoutes()).toEqual([{ provider: 'alpha', model: 'small' }])
      expect(settings.defaultRoute()).toEqual({ provider: 'beta', model: 'default' })
      const detached = settings.allowedRoutes()!
      detached.pop()
      await config.update({ allowedModels: [{ provider: 'gamma', model: 'large' }], enabled: false })
      expect(settings.allowedRoutes()).toBeUndefined()
      expect(settings.defaultRoute()).toEqual({ provider: 'beta', model: 'default' })
      await config.update({ enabled: true })
      expect(settings.allowedRoutes()).toEqual([{ provider: 'gamma', model: 'large' }])
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
