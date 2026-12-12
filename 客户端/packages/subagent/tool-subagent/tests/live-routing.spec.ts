/** Live Host settings govern schema and execution for an already composed Agent. */
import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SubagentRuntime, { type SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { MockAdapter } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountWorkingDirectoryFixture } from '../../subagent/tests/working-directory-fixture.ts'
import { mountScriptedProvider } from './scripted-provider.ts'
import * as tool from '../src/index.ts'
import SubagentModelSelectionConfig from '../src/model-selection-settings.ts'
import { text } from './harness.ts'

it('revalidates allowed routes, disabled selection and child defaults for each execution and schema read', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const live = await liveConfig(ctx, SubagentModelSelectionConfig, {
    enabled: true, allowedModels: [{ provider: 'alpha', model: 'first' }],
  })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(SubagentRuntime)
  ctx.llm.registerAdapter(['alpha'], new MockAdapter([]))
  const starts: SubagentStartRequest[] = []
  await mountScriptedProvider(ctx, { name: 'scripted', onStart: (request) => { starts.push(request) } })
  const { agent } = await ctx.agents.create({
    sessionId: SessionId('live-routing-parent'),
    agentOptions: { provider: 'alpha', model: 'parent' },
    setup: async (agentCtx, parent) => {
      const fiber = agentCtx.inject(tool.inject, binding => tool.apply(binding, {
        provider: 'scripted', modelSelectionSettings: true, maxDepth: 'provider-managed',
      }, parent.session))
      await fiber.await()
    },
  })
  let counter = 0
  const call = (name: string, arguments_: object) => ctx.tools.execute({
    name, callId: ToolCallId(`live-routing-${++counter}`), arguments: arguments_, agent, signal: new AbortController().signal,
  })
  const arguments_ = { description: 'live route', prompt: 'work', provider: 'alpha', model: 'second' }
  expect((await call('subagent', arguments_)).isError).toBe(true)
  await live.update({ allowedModels: [{ provider: 'alpha', model: 'second' }] })
  expect((await call('subagent', arguments_)).isError).toBe(false)
  expect(starts.at(-1)?.agentOptions).toMatchObject({ provider: 'alpha', model: 'second' })
  expect(text(await call('list_subagent_models', { provider: 'alpha', model: 'second' }))).toContain('alpha/second')
  await live.update({ enabled: false, defaultModel: { provider: 'alpha', model: 'fallback' } })
  const schema = ctx.tools.schemas(agent).find(value => value.name === 'subagent')
  expect(schema?.parameters).not.toHaveProperty('properties.provider')
  expect(ctx.tools.schemas(agent).some(value => value.name === 'list_subagent_models')).toBe(false)
  expect((await call('subagent', arguments_)).isError).toBe(true)
  expect((await call('list_subagent_models', {})).isError).toBe(true)
  expect((await call('subagent', { description: 'default', prompt: 'work' })).isError).toBe(false)
  expect(starts.at(-1)?.agentOptions).toMatchObject({ provider: 'alpha', model: 'fallback' })
  await live.update({ defaultModel: { provider: 'alpha', model: 'changed' } })
  expect((await call('subagent', { description: 'default', prompt: 'work' })).isError).toBe(false)
  expect(starts.at(-1)?.agentOptions).toMatchObject({ provider: 'alpha', model: 'changed' })
})
