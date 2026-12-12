/** Host command dispatch cannot send slash text to a model or let a non-admin reset a session. */
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { h, Satori } from '@deepseek-ai/cordis-plugin-im-core'
import { FakeAdapter, createTextMode } from '@deepseek-ai/cordis-plugin-im-core/testing'
import type { ImChatKey, ImMessageKey, ImSourceId, ImMessageEvent } from '@deepseek-ai/dsh-im'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })

it('denies a privileged reset before routing while returning a durable command receipt', async () => {
  const module = await import('../src/index.ts')
  expect(module?.apply, 'IM commands must be dispatched by the host, not the model').toBeTypeOf('function')
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(new MemoryMediaPool()))
  const facility = new DomainFacility(ctx, { backend: 'memory' })
  ctx.provide('storageDomain', facility)
  ctx.effect(() => () => facility.closeAll())
  let resets = 0
  let reachedModel = false
  const replies: unknown[] = []
  const im = { sessions: { forChat: () => [], reset: async () => { resets += 1 } } }
  const install = (name: string, value: unknown) => ctx.provide(name, value)
  install('im', im)
  install('commands', { list: () => [] })
  install('agents', {})
  ctx.on('im/message', async (_event, next) => { reachedModel = true; return next() })
  await ctx.plugin(module, module.Config({ allow: 'admins', admins: ['owner'], locale: 'en' }))
  await ctx.plugin(Satori)
  await ctx.plugin(FakeAdapter, { modes: { text: createTextMode() } })
  const bot = ctx.bots.find(value => value instanceof FakeAdapter)!
  const event: ImMessageEvent = {
    message: {
      key: `${bot.id}|clear-1` as ImMessageKey, command: { name: 'clear', rawInput: '' }, addressed: true, seq: 1,
      chat: { key: `${bot.id}|home` as ImChatKey, bot: bot.id, source: 'test' as ImSourceId, ref: { id: 'home', type: 'group' } },
      sender: { id: 'other', self: false }, content: h('message', h.text('/clear')), text: '/clear',
      mentions: { self: true, all: false, users: [] }, time: 1000, via: 'platform',
    },
    source: { id: 'test', bot: bot.id, writable: true, store: 'all' },
    bot,
    reply: async (content) => { replies.push(content); return { status: 'confirmed' } },
    send: () => Promise.reject(new Error('No ordinary send expected')),
    deliver: () => Promise.reject(new Error('No model delivery expected')),
  }
  const outcome = await ctx.waterfall('im/message', event, async () => ({ kind: 'ignored' }))
  expect(outcome).toMatchObject({ kind: 'handled', by: 'session-commands' })
  expect(reachedModel).toBe(false)
  expect(resets).toBe(0)
  expect(replies).toHaveLength(1)
  expect(JSON.stringify(replies[0])).toMatch(/permission|allowed|admin/i)
  expect(await ctx.waterfall('im/message', event, async () => ({ kind: 'ignored' }))).toEqual(outcome)
  expect(replies[1]).toEqual(replies[0])
  expect(resets).toBe(0)
})
