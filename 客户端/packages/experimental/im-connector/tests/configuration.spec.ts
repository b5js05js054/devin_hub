/** Connector configuration persists bot records separately from credentials; adapters never connect in this test. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import Credentials from '@deepseek-ai/dsh-credentials-local'

it('stores multiple disabled bots without exposing secrets and refuses duplicate applications', async () => {
  const module = await import('../src/index.ts').catch((error: unknown) => {
    if (error instanceof Error && /Cannot find|Failed to load|does not exist/.test(error.message)) return undefined
    throw error
  })
  expect(module?.default, 'IM bots require a persistent connector service').toBeTypeOf('function')
  const root = await mkdtemp(join(tmpdir(), 'dsh-im-bots-'))
  const ctx = new Context()
  const provide = (name: string, value: unknown) => ctx.provide(name, value)
  try {
    await ctx.plugin(Storage)
    await ctx.plugin(JsonStorage, { root: join(root, 'domains') })
    await ctx.plugin(Domains, { backend: 'json' })
    await ctx.plugin(Credentials, { path: join(root, 'credentials.yml'), watch: false })
    // Only admission configuration is consumed for disabled bots; no external platform is mounted.
    provide('satori', {})
    provide('bots', [])
    provide('im', { sources: { check: () => {}, provide: () => () => {} } })
    const fiber = await ctx.plugin(module!.default)
    const platform = {
      id: 'offline', options: z.object({}), satoriId: (id: string) => 'offline:' + id,
      adapter: { apply: () => { throw new Error('Disabled bots must not connect') } },
      adapterConfig: () => ({}),
    }
    const off = ctx.imConnector.registerPlatform(platform)
    const first = await ctx.imConnector.create({
      platform: 'offline', label: 'First', appId: '1', secret: 'TEST-SECRET-1', enabled: false,
      access: { chats: ['home'], users: ['alice'], writable: false },
    })
    const second = await ctx.imConnector.create({
      platform: 'offline', label: 'Second', appId: '2', secret: 'TEST-SECRET-2', enabled: false,
      access: { chats: [], users: ['owner'], writable: true,
        dispatch: { agentPreset: 'im', provider: 'mock', model: 'mock', cwd: root } },
    })
    expect(ctx.imConnector.list().map(bot => bot.appId)).toEqual(['1', '2'])
    expect(ctx.imConnector.state(first.id)).toEqual({ kind: 'stopped' })
    expect(JSON.stringify(ctx.imConnector.list())).not.toContain('TEST-SECRET')
    expect(await readFile(join(root, 'credentials.yml'), 'utf8')).toContain('TEST-SECRET-1')
    await expect(ctx.imConnector.create({
      platform: 'offline', label: 'Duplicate', appId: '1', secret: 'OTHER', enabled: false,
      access: { chats: [], users: ['owner'], writable: false },
    })).rejects.toMatchObject({ code: 'conflict' })
    await ctx.imConnector.update(second.id, { label: 'Renamed' })
    expect(ctx.imConnector.get(second.id)?.access.dispatch?.cwd).toBe(root)
    await ctx.imConnector.remove(first.id)
    expect(ctx.imConnector.list().map(bot => bot.label)).toEqual(['Renamed'])
    await off()
    await fiber.dispose()
    expect(ctx.get('imConnector')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
