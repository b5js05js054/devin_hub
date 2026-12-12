/** Publishing tools must refuse lossy target capabilities rather than claiming a degraded send succeeded. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { Satori, h } from '@deepseek-ai/cordis-plugin-im-core'
import * as Markdown from '@deepseek-ai/cordis-plugin-im-markdown'
import { FakeAdapter, createTextMode } from '@deepseek-ai/cordis-plugin-im-core/testing'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Llm from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import FileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Projections from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import { ImChatKey, ImMessageKey, ImSourceId, type ImMessage, type ImSessionRecord } from '../src/api.ts'
import { Config } from '../src/config.ts'
import { ImStore } from '../src/store.ts'
import { ImSender } from '../src/send.ts'
import { applyTools } from '../src/tools.ts'

it.each(['im_send', 'im_reply', 'im_send_file'])('%s refuses an element the target cannot publish before platform I/O', async (name) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-im-capability-'))
  const ctx = new Context()
  const config = Config({ retryIntervalMs: 60000 })
  let sender: ImSender | undefined
  let store: ImStore | undefined
  try {
    await ctx.plugin(Storage)
    ctx.storage.backend.register('memory', new MemoryStorageBackend(new MemoryMediaPool()))
    const facility = new DomainFacility(ctx, { backend: 'memory' })
    ctx.provide('storageDomain', facility)
    ctx.effect(() => () => facility.closeAll())
    await ctx.plugin(Satori)
    await ctx.plugin(Markdown)
    await ctx.plugin(FakeAdapter, { modes: { text: createTextMode() }, selfId: 'bot-user' })
    await ctx.plugin(Tools)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(Projections)
    await ctx.plugin(Llm)
    await ctx.plugin(SessionStore)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(AgentLoop, { agents: [] })
    await ctx.plugin(FileSystem, { cwd: root })
    await ctx.plugin(WorkingDirectory, { defaultDirectory: root })
    const bot = ctx.bots.find(value => value instanceof FakeAdapter)!
    const chat = ImChatKey(bot.id, 'home')
    const message: ImMessage = {
      key: ImMessageKey(bot.id, 'in-1'), seq: 1, chat: { key: chat, bot: bot.id, ref: { id: 'home', type: 'group' }, source: ImSourceId('team') },
      sender: { id: 'alice', self: false }, content: h('message', h.text('Original')), text: 'Original',
      mentions: { self: true, all: false, users: [] }, addressed: true, time: 1000, via: 'platform',
    }
    const record: ImSessionRecord = {
      key: 'session', owner: 'test', sessionId: SessionId('im-test'), generation: 0,
      composition: { agentPreset: 'im', cwd: root, provider: 'mock', model: 'mock' },
      bindings: [{ chat, writable: true, home: true }], createdAt: 1000, lastActiveAt: 1000,
    }
    const sessions = { of: () => record, get: () => record, trigger: () => undefined }
    store = new ImStore(ctx, config)
    await store.start()
    await store.touchChat(message.chat)
    await store.put(message, 'none')
    sender = new ImSender(ctx, config, { store, sessions, source: () => ({ id: ImSourceId('team'), bot: bot.id, writable: true, store: 'all' }) })
    await sender.start()
    const currentSender = sender
    const host = {
      sessions, history: store, outputs: { get: () => undefined },
      bot: () => bot, readMessage: async () => message, members: async () => ({ data: [] }),
      media: { read: async () => { throw new Error('No media read expected') }, readFile: async () => { throw new Error('No media read expected') } },
      send: currentSender.send.bind(currentSender),
    }
    applyTools(ctx, host, config)
    const { agent } = await ctx.agents.create({ sessionId: record.sessionId, meta: { cwd: root } })
    const file = join(root, 'sample.bin')
    await writeFile(file, new Uint8Array([0, 255, 1]))
    const args = name === 'im_send_file' ? { chat, path: file }
      : name === 'im_reply' ? { chat, message: '#1', text: 'Answer' }
        : { chat, text: '![not representable](data:image/png;base64,AA==)' }
    const result = await agent.ctx.tools.execute({
      name, arguments: args, callId: ToolCallId(name), agent, signal: new AbortController().signal,
    })
    expect(result.value).toMatchObject({ status: 'failed' })
    expect(bot.operations.filter(operation => operation.op === 'send' || operation.op === 'upload')).toEqual([])
  } finally {
    await sender?.dispose()
    await store?.dispose()
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
