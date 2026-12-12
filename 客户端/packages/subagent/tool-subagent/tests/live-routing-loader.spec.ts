/** Live delegation authorization through a real cordis.yml Loader tree. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import SubagentRuntime, { type SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import { mountWorkingDirectoryFixture } from '../../subagent/tests/working-directory-fixture.ts'
import { mountScriptedProvider } from './scripted-provider.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as tool from '../src/index.ts'
import ModelSettings from '../src/model-selection-settings.ts'

it('loads live settings, delegates with the new policy and records a fixed model switch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-live-delegation-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const adapter = new MockAdapter(Array.from({ length: 4 }, () => textResponse('done')))
  const starts: SubagentStartRequest[] = []
  const external = { name: 'external-fixture', inject: ['llm', 'subagents'], async apply(ctx: Context) {
    ctx.llm.registerAdapter(['alpha'], adapter)
    await mountScriptedProvider(ctx, { name: 'scripted', onStart: (request) => { starts.push(request) } })
  } }
  const cwd = { name: 'working-directory-fixture', apply: mountWorkingDirectoryFixture }
  const modules = new Map<string, unknown>([
    ['llm', LlmRuntime], ['sessions', SessionStore], ['projection', SessionProjectionRegistry],
    ['prompt', SystemPrompt], ['tools', ToolRuntime], ['agents', AgentRegistry], ['loop', AgentLoop],
    ['subagents', SubagentRuntime], ['settings', ModelSettings], ['external', external], ['cwd', cwd], ['delegation', tool],
  ])
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    ...['llm', 'sessions', 'projection', 'prompt', 'tools', 'agents', 'cwd', 'subagents', 'external'].map(name => ({ name })),
    { id: 'selection-settings', name: 'settings', config: { enabled: true, allowedModels: [{ provider: 'alpha', model: 'old' }] } },
    { name: 'loop', config: { agents: [] } },
  ]))
  const childConfigPath = join(root, 'agent.cordis.yml')
  await writeFile(childConfigPath, JSON.stringify([{ name: 'delegation', config: { provider: 'scripted', modelSelectionSettings: true } }]))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const internal: ModuleLoaderV2 = {
    version: 'v2', loadCache: new Map(),
    import(specifier) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return Promise.resolve(modules.get(specifier))
    },
    register(): never { throw new Error('unexpected registration') },
    getOrCreateModuleJob(): never { throw new Error('unexpected module job') },
    resolveSync(): never { throw new Error('unexpected resolve') },
    load(): never { throw new Error('unexpected load') },
  }
  ctx.loader.internal = internal
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  const { agent } = await ctx.agents.create({
    sessionId: SessionId('loader-live-delegation'), agentOptions: { provider: 'alpha', model: 'parent' },
    setup: async (agentCtx) => {
      const include = await agentCtx.plugin(Include, { path: pathToFileURL(childConfigPath).href })
      await include.await()
    },
  })
  const settings = [...ctx.loader.entries()].find(entry => entry.options.id === 'selection-settings')!
  await settings.update({ config: { enabled: true, allowedModels: [{ provider: 'alpha', model: 'new' }] } })
  await settings.fiber!.await()
  const result = await ctx.tools.execute({ name: 'subagent', callId: ToolCallId('loader-delegation'),
    arguments: { description: 'new route', prompt: 'work', provider: 'alpha', model: 'new' },
    agent, signal: new AbortController().signal })
  expect(result.isError).toBe(false)
  expect(starts.at(-1)?.agentOptions).toMatchObject({ provider: 'alpha', model: 'new' })
  await ctx.subagents.waitForChildren(agent)
  await agent.whenIdle()
  const firstRequest = adapter.requests.length
  for (const model of ['parent', 'selected']) {
    agent.model!.select({ provider: 'alpha', model })
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: model }] }))
    await agent.whenIdle()
  }
  expect(adapter.requests.slice(firstRequest).map(request => request.model)).toEqual(['parent', 'selected'])
  expect(adapter.requests.at(-1)?.messages.filter(message => message.role === 'user' && message.source?.kind === 'model-selection')).toHaveLength(1)
})
