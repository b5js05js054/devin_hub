/** The opt-in platform contributes one reversible bot registration and creates no application on load. */
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'

it('registers the lark platform without starting a bot and withdraws it on unload', async () => {
  const module = await import('../src/index.ts').catch((error: unknown) => {
    if (error instanceof Error && /Cannot find|Failed to load|does not exist/.test(error.message)) return undefined
    throw error
  })
  expect(module?.apply, 'A bot device flow must have a usable platform registration').toBeTypeOf('function')
  const ctx = new Context()
  const platforms: { id: string; provision?: (...args: never[]) => unknown }[] = []
  const provide = (name: string, value: unknown) => ctx.provide(name, value)
  let withdrawn = false
  provide('imConnector', { registerPlatform(platform: typeof platforms[number]) {
    platforms.push(platform)
    return async () => { withdrawn = true }
  } })
  provide('http', { post: () => { throw new Error('Plugin loading must not contact a platform') } })
  try {
    const fiber = await ctx.plugin(module!)
    expect(platforms.map(platform => platform.id)).toEqual(['lark'])
    expect(platforms[0]?.provision).toBeTypeOf('function')
    await fiber.dispose()
    expect(withdrawn).toBe(true)
  } finally { await ctx.fiber.dispose() }
})
