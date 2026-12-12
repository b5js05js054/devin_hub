/** The Bots Remote must reject unsafe provisioning pages and never claim a bot was created after refusal. */
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'

it('aborts a provisioning stream that names an unsafe page and publishes no created frame', async () => {
  const module = await import('../src/index.ts').catch((error: unknown) => {
    if (error instanceof Error && /Cannot find|Failed to load|does not exist/.test(error.message)) return undefined
    throw error
  })
  expect(module?.default, 'The Bots page requires its Host Remote').toBeTypeOf('function')
  const ctx = new Context()
  const provide = (name: string, value: unknown) => ctx.provide(name, value)
  provide('imConnector', {
    async provision(request: { interaction: { notify(value: { message: string; url: string }): void }; signal: AbortSignal }) {
      request.interaction.notify({ message: 'Untrusted page', url: 'file:///should-not-open' })
      request.signal.throwIfAborted()
      throw new Error('Refused flow must not continue')
    },
  })
  try {
    await ctx.plugin(module!.default)
    const frames: unknown[] = []
    const run = async () => {
      for await (const frame of ctx.imConnectorController.provision({
        platform: 'offline', label: 'Offline', admitOwner: true,
        access: { chats: [], users: [], writable: false },
      }, new AbortController().signal)) frames.push(frame)
    }
    await expect(run()).rejects.toMatchObject({ code: 'imConnector/provision-failed', details: { reason: 'page' } })
    expect(frames).toEqual([])
  } finally { await ctx.fiber.dispose() }
})
