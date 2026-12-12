/** Real cordis.yml IM composition over the existing Agent/Session API; only the model and platform are scripted. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { dump } from 'js-yaml'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionStore from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Presets from '@deepseek-ai/dsh-agent-preset-registry'
import Preset from '@deepseek-ai/dsh-agent-preset'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import FileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Llm, { LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'

const owned: { ctx: Context; root: string }[] = []
afterEach(async () => {
  for (const { ctx, root } of owned.splice(0)) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

/** External model stand-in; the real loop still assembles and durably records each request and answer. */
class Model extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'Private answer, not an implicit IM send.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Private answer, not an implicit IM send.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('loads IM from cordis.yml, logs inbound input, and publishes only through granted idempotent tools', async () => {
  const imModule = await import('../src/index.ts')
  expect(imModule?.default, 'The opt-in IM service must be loadable by Cordis').toBeTypeOf('function')
  const { Satori, h } = await import('@deepseek-ai/cordis-plugin-im-core')
  const { FakeAdapter, createTextMode } = await import('@deepseek-ai/cordis-plugin-im-core/testing')
  const markdown = await import('@deepseek-ai/cordis-plugin-im-markdown')
  const { ImChatKey, ImMessageKey } = await import('../src/api.ts')
  const root = await mkdtemp(join(tmpdir(), 'dsh-im-loader-'))
  const ctx = new Context()
  owned.push({ ctx, root })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const model = new Model()
  const modules = new Map<string, unknown>([
    ['llm', Llm], ['sessions', SessionStore], ['projections', SessionProjections],
    ['system-prompt', SystemPrompt], ['tools', Tools], ['agents', AgentRegistry],
    ['persistence', Persistence], ['agent-loop', AgentLoop], ['storage', Storage],
    ['storage-json', JsonStorage], ['domains', Domains], ['presets', Presets],
    ['preset', Preset], ['attachments', Attachments], ['fs', FileSystem], ['cwd', WorkingDirectory], ['satori', Satori],
    ['markdown', markdown], ['im', imModule],
    ['model', { name: 'fixture-model', inject: ['llm'], apply(child: Context) { child.llm.registerAdapter(['mock'], model) } }],
    ['bot', { name: 'fixture-platform', inject: ['im', 'satori'], async apply(child: Context) {
      child.effect(() => child.im.sources.provide({
        id: 'team', bot: 'fake:bot', users: ['alice'], writable: true,
        dispatch: { agentPreset: 'im', provider: 'mock', model: 'mock', cwd: root },
      }))
      await child.plugin(FakeAdapter, { modes: { text: createTextMode() }, selfId: 'bot-user' })
    } }],
  ])
  Object.defineProperty(ctx.loader, 'internal', { configurable: true, value: {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error('Unexpected test plugin: ' + specifier)
      return modules.get(specifier)
    },
  } })
  const rows = [
    { name: 'llm' }, { name: 'sessions' }, { name: 'projections' }, { name: 'system-prompt' },
    { name: 'tools', config: { mode: 'native' } }, { name: 'agents' },
    { name: 'persistence', config: { root: join(root, 'sessions'), compression: 'none' } },
    { name: 'agent-loop', config: { agents: [] } }, { name: 'storage' },
    { name: 'storage-json', config: { root: join(root, 'domains') } },
    { name: 'domains', config: { backend: 'json' } }, { name: 'presets', config: { default: 'im' } },
    { name: 'preset', config: { id: 'im', plugins: [] } },
    { name: 'attachments', config: { dshHome: root } },
    { name: 'fs', config: { cwd: root } }, { name: 'cwd', config: { defaultDirectory: root } }, { name: 'satori' },
    { name: 'markdown' }, { name: 'im' }, { name: 'model' }, { name: 'bot' },
  ]
  const file = join(root, 'cordis.yml')
  await writeFile(file, dump(rows))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(row => row.fiber === undefined).map(row => row.options.name)).toEqual([])
  const bot = ctx.bots.find(candidate => candidate instanceof FakeAdapter)
  expect(bot).toBeInstanceOf(FakeAdapter)
  if (!(bot instanceof FakeAdapter)) throw new Error('Platform did not load')
  const message = {
    id: 'in-1', chat: { id: 'home', type: 'group' as const }, sender: { id: 'alice', name: 'Alice' },
    content: h('message', h.text('Hello from IM')), mentions: { self: true, all: false, users: [] },
    time: 1000, referrer: undefined, raw: null,
  }
  await bot.receive(bot.session({ type: 'message', id: message.id, timestamp: message.time, message }))
  await expect.poll(() => ctx.im.sessions.list().length).toBe(1)
  const record = ctx.im.sessions.list()[0]!
  await expect.poll(() => ctx.im.status().recent.find(value => value.key === ImMessageKey(bot.id, 'in-1'))?.outcome.kind)
    .toBe('handled')
  const agent = await ctx.im.sessions.agent(record.sessionId)
  await agent.whenIdle()
  expect(model.requests).toHaveLength(1)
  expect(JSON.stringify(model.requests[0]?.messages)).toContain('Hello from IM')
  expect((model.requests[0]?.tools ?? []).map(tool => tool.name)).toEqual(expect.arrayContaining([
    'im_read', 'im_history', 'im_members', 'im_send', 'im_reply', 'im_send_file', 'im_read_image', 'im_read_file',
  ]))
  expect(bot.operations.filter(operation => operation.op === 'send')).toEqual([])
  expect(ctx.im.history.get(ImMessageKey(bot.id, 'in-1'))?.text).toBe('Hello from IM')
  await ctx.sessions.flush(agent.session)
  const reader = await ctx.sessionPersistence.open(agent.session.id, 'read')
  try {
    const log = await reader.read()
    expect(JSON.stringify(log.events)).toContain('Hello from IM')
  } finally { await reader.close() }
  const execute = (name: string, args: unknown, id: string) => agent.ctx.tools.execute({
    agent, name, arguments: args, callId: ToolCallId(id), signal: new AbortController().signal,
  })
  const chat = ImChatKey(bot.id, 'home')
  const first = await execute('im_send', { chat, text: 'An explicit answer' }, 'send-1')
  expect(first.isError).toBe(false)
  expect(first.value).toMatchObject({ status: 'confirmed' })
  expect((await execute('im_send', { chat, text: 'An explicit answer' }, 'send-1')).value).toEqual(first.value)
  expect(bot.operations.filter(operation => operation.op === 'send')).toHaveLength(1)
  expect((await execute('im_send', { chat: ImChatKey(bot.id, 'other'), text: 'Not permitted' }, 'send-2')).value)
    .toMatchObject({ status: 'error', code: 'access' })
  expect(bot.operations.filter(operation => operation.op === 'send')).toHaveLength(1)
  await ctx.im.agentHost.dispose(agent.session.id)
  const resumed = await ctx.im.sessions.agent(record.sessionId)
  expect(resumed.session.id).toBe(agent.session.id)
  const resumedReader = await ctx.sessionPersistence.open(resumed.session.id, 'read')
  try { expect((await resumedReader.read()).events.some(event => event.type === 'user/message')).toBe(true) }
  finally { await resumedReader.close() }
})
