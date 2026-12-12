/** SDK goal completion follows native automatic rounds, not an intermediate idle. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import Commands from '@deepseek-ai/dsh-commands'
import * as CommandGoal from '@deepseek-ai/dsh-command-goal'
import Goals from '@deepseek-ai/dsh-goal'
import * as GoalDriver from '@deepseek-ai/dsh-goal-round-driver'
import type { HarnessSdkNotificationMap } from '@deepseek-ai/dsh-sdk-protocol'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { HarnessSdkJsonRpcServer } from '../src/server.ts'

it('completes the SDK goal query only after the native round limit stops automatic continuation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sdk-f43-goal-'))
  const ctx = new Context()
  const cleanup: { server?: HarnessSdkJsonRpcServer } = {}
  onTestFinished(async () => {
    try { await cleanup.server?.shutdown() } finally {
      try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
    }
  })
  const config = join(root, 'cordis.yml')
  await writeFile(config, [
    '- name: cordis:kernel', '- name: cordis:commands',
    '- name: cordis:goals', '  config: { defaultMaxGoalRounds: 2 }',
    '- name: cordis:command-goal', '- name: cordis:goal-driver', '',
  ].join('\n'))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins.kernel = { name: 'kernel', async apply(current: Context) {
    await mountAgentLoopTestDependencies(current, { workingDirectory: true })
    await current.plugin(AgentLoop, { agents: [] })
  } }
  ctx.loader.builtins.commands = Commands
  ctx.loader.builtins.goals = Goals
  ctx.loader.builtins['command-goal'] = CommandGoal
  ctx.loader.builtins['goal-driver'] = GoalDriver
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const model = new MockAdapter([textResponse('READY'), textResponse('FIRST'), textResponse('SECOND')])
  ctx.effect(() => ctx.llm.registerAdapter(['mock'], model))
  const completed = Promise.withResolvers<HarnessSdkNotificationMap['session.query.completed']>()
  const completionTurns: number[] = []
  const server = new HarnessSdkJsonRpcServer(ctx, {
    request: async () => { throw new Error('Goal commands must not ask the SDK host for input') },
    notify(method, params) {
      if (method !== 'session.query.completed') return
      const agent = ctx.agents.get(SessionId('main'))!
      completionTurns.push(agent.session.snapshotEvents().filter(event => event.type === 'turn/end').length)
      completed.resolve(params as HarnessSdkNotificationMap['session.query.completed'])
    },
  })
  cleanup.server = server
  await server.initialize({ cwd: root, provider: 'mock', model: 'mock' })
  await server.prompt({ sessionId: 'main', contentBlocks: [{ type: 'text', text: 'Begin the same task.' }] })
  await server.wait({ sessionId: 'main' })
  const result = await server.query({ sessionId: 'main', contentBlocks: [{ type: 'text', text: '/goal Verify the change.' }] })
  expect(result).toMatchObject({ kind: 'command', execution: { result: { kind: 'success' } } })
  if (result.kind !== 'command') throw new Error('The goal command was submitted as a prompt')
  expect(await completed.promise).toEqual({
    sessionId: 'main', commandId: result.execution.commandId, finalResponse: 'SECOND', finishReason: 'error',
  })
  await server.wait({ sessionId: 'main' })
  const agent = ctx.agents.get(SessionId('main'))!
  expect(ctx.goals.get(agent)).toMatchObject({ phase: 'blocked', roundsStarted: 2, blockedReason: { code: 'round-limit' } })
  expect(completionTurns).toEqual([3])
  expect(model.requests).toHaveLength(3)
  const events = agent.session.snapshotEvents()
  expect(events.flatMap(event => event.type === 'goal/change' ? [event.data.operation] : [])).toEqual(['create', 'block'])
  expect(events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'goal'
    ? [event.data.source.round] : [])).toEqual([1, 2])
  expect(events.filter(event => event.type === 'sandbox/mode' || event.type === 'approval/policy')).toEqual([])
})
