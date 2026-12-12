import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import Commands, { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { HarnessSdkJsonRpcServer } from '../src/server.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'sdk-f43-loader-'))
  const ctx = new Context()
  let server: HarnessSdkJsonRpcServer | undefined
  onTestFinished(async () => {
    try { await server?.shutdown() } finally {
      try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
    }
  })
  const config = join(root, 'cordis.yml')
  await writeFile(config, '- name: cordis:kernel\n- name: cordis:commands\n')
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const kernel = { name: 'kernel', async apply(current: Context) {
    await mountAgentLoopTestDependencies(current)
    await current.plugin(AgentLoop, { agents: [] })
  } }
  ctx.loader.builtins.kernel = kernel
  ctx.loader.builtins.commands = Commands
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const model = new MockAdapter([textResponse('model reply')])
  ctx.llm.registerAdapter(['mock'], model)
  const notifications: { method: string; params?: object }[] = []
  server = new HarnessSdkJsonRpcServer(ctx, {
    request: async () => { throw new Error('Unexpected host request') },
    notify(method, params) { notifications.push({ method, params }) },
  })
  await server.initialize({ cwd: root, provider: 'mock', model: 'mock' })
  return { ctx, server, model, notifications }
}

it('routes registered native command identity through Loader without a model request', async () => {
  const f = await fixture()
  f.ctx.commands.register({
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-command-compact'), name: 'compact', description: 'Compact fixture',
    handler: () => ({ kind: 'success', text: 'compacted' }),
  })
  const result = await f.server.handleRequest('session/query', { sessionId: 'main', contentBlocks: [{ type: 'text', text: ' /compact ' }] })
  expect(result).toMatchObject({ kind: 'command', execution: { result: { kind: 'success', text: 'compacted' } } })
  expect(f.model.requests).toHaveLength(0)
  expect(f.ctx.agents.get(SessionId('main'))!.session.snapshotEvents().map(e => e.type)).toEqual(['command/run', 'command/done'])
  expect(f.notifications.at(-1)).toMatchObject({ method: 'session.query.completed', params: { finalResponse: 'compacted', finishReason: 'completed' } })
})

it('keeps unrecognized command text on the ordinary prompt path verbatim', async () => {
  const f = await fixture()
  expect(await f.server.handleRequest('session/query', { sessionId: 'main', contentBlocks: [{ type: 'text', text: ' /unknown keep\n' }] }))
    .toMatchObject({ kind: 'prompt', messageId: expect.any(String) })
  await f.server.wait({ sessionId: 'main' })
  expect(JSON.stringify(f.model.requests)).toContain('/unknown keep')
})

it('waits for command-started model work before correlated completion', async () => {
  const f = await fixture()
  f.ctx.commands.register({
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-plan-mode'), name: 'plan', description: 'Plan fixture',
    handler: ({ agent }) => {
      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Generate the plan' }], source: { kind: 'user' } }))
      return { kind: 'success', text: 'plan enabled' }
    },
  })
  await f.server.handleRequest('session/query', { sessionId: 'main', contentBlocks: [{ type: 'text', text: '/plan task' }] })
  await f.server.wait({ sessionId: 'main' })
  expect(f.notifications.at(-1)).toMatchObject({ method: 'session.query.completed', params: { finalResponse: 'model reply', finishReason: 'completed' } })
})

it('rejects runtime handler errors instead of retrying them as ordinary prompts', async () => {
  const f = await fixture()
  f.ctx.commands.register({
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-command-compact'), name: 'compact', description: 'Failure fixture',
    handler: () => { throw new Error('native handler failed') },
  })
  await expect(f.server.handleRequest('session/query', { sessionId: 'main', contentBlocks: [{ type: 'text', text: '/compact' }] }))
    .rejects.toThrow('native handler failed')
  expect(f.model.requests).toHaveLength(0)
})

it('rejects malformed routing content before a Session is created', async () => {
  const f = await fixture()
  for (const contentBlocks of [[], [{ type: 'text', text: 12 }], [null]]) {
    await expect(f.server.handleRequest('session/query', { sessionId: 'bad', contentBlocks })).rejects.toThrow(TypeError)
  }
  expect(f.ctx.agents.list()).toHaveLength(0)
})
