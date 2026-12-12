/** Telegram keys are credentials; rebuildable cursors belong to the domain store. No Telegram login runs here. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import type { TelegramStore } from '../src/store.ts'

it('reopens Telegram grant and cursors separately and withdraws its service on unload', async () => {
  const module = await import('../src/index.ts')
  expect(module?.apply, 'Telegram must have a durable storage provider').toBeTypeOf('function')
  const root = await mkdtemp(join(tmpdir(), 'dsh-im-telegram-'))
  const contexts: Context[] = []
  try {
    const open = async () => {
      const ctx = new Context()
      contexts.push(ctx)
      await ctx.plugin(Storage)
      await ctx.plugin(JsonStorage, { root: join(root, 'domains') })
      await ctx.plugin(Domains, { backend: 'json' })
      await ctx.plugin(Credentials, { path: join(root, 'credentials.yml'), watch: false })
      await ctx.plugin(module)
      return ctx
    }
    const first = await open()
    const firstStore = first.get('telegram-store') as TelegramStore | undefined
    if (firstStore === undefined) throw new Error('Telegram storage did not mount')
    await firstStore.writeGrant('telegram:1', { v: 1, keys: { 2: 'AQID' }, kv: {} })
    await firstStore.writeState('telegram:1', 'cursors', { updates_pts: 17 })
    await first.fiber.dispose()
    expect(first.get('telegram-store')).toBeUndefined()
    const second = await open()
    const secondStore = second.get('telegram-store') as TelegramStore | undefined
    if (secondStore === undefined) throw new Error('Telegram storage did not remount')
    expect(await secondStore.readGrant('telegram:1')).toEqual({ v: 1, keys: { 2: 'AQID' }, kv: {} })
    expect(await secondStore.readState('telegram:1', 'cursors')).toEqual({ updates_pts: 17 })
  } finally {
    for (const ctx of contexts) await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
