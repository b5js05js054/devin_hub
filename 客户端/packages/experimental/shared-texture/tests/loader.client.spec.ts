// @vitest-environment jsdom
/** Loader activation of the Desktop texture bridge; the external shell alone supplies textures. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { afterEach, expect, it, vi } from 'vitest'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  vi.unstubAllGlobals()
})

it('provides no bridge in Web and releases the Desktop bridge on unload', async () => {
  const entry = await import('../src/client/index.ts')
  expect(entry, 'Desktop shared textures need a real Client Loader entry').toBeDefined()
  if (entry === undefined) return
  const boot = async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Loader)
    Object.assign(ctx.loader.builtins, { include: Include, textures: entry })
    const entryId = await ctx.loader.create({ name: 'cordis:textures' })
    await ctx.loader.await()
    return { ctx, entryId }
  }
  vi.stubGlobal('dshDesktop', undefined)
  const web = await boot()
  expect(web.ctx.get('sharedTexture')).toBeUndefined()
  const textures = { onFrame: () => () => {} }
  vi.stubGlobal('dshDesktop', { textures })
  const desktop = await boot()
  expect(desktop.ctx.get('sharedTexture')).toBe(textures)
  desktop.ctx.loader.remove(desktop.entryId)
  await desktop.ctx.loader.await()
  expect(desktop.ctx.get('sharedTexture')).toBeUndefined()
})
