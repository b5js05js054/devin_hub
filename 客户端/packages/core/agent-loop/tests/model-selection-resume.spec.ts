/** Model intent survives an actual JSONL writer release and Agent resume. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import { MockAdapter, textResponse } from './mock-adapter.ts'

it('resumes a pending model choice ahead of the previous header and creation options', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-model-resume-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(Jsonl, { root, compression: 'none' })
  await ctx.plugin(AgentLoop, { agents: [] })
  const adapter = new MockAdapter([textResponse('one'), textResponse('two')])
  ctx.llm.registerAdapter(['mock'], adapter)
  const id = SessionId('resume-pending-model')
  const created = await ctx.agents.create({ sessionId: id, agentOptions: { provider: 'mock', model: 'old' } })
  created.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } }))
  await created.agent.whenIdle()
  created.agent.model!.select({ provider: 'mock', model: 'pending' })
  await ctx.sessions.flush(created.agent.session)
  await created.dispose()
  const resumed = await ctx.agents.resume({ resumeSessionId: id, agentOptions: { provider: 'mock', model: 'creation' } })
  expect(resumed.agent.model!.current()).toEqual({ provider: 'mock', model: 'pending' })
  resumed.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'second' }], source: { kind: 'user' } }))
  await resumed.agent.whenIdle()
  expect(adapter.requests.map(request => request.model)).toEqual(['old', 'pending'])
  expect(resumed.agent.session.requestHeader()?.config.model).toBe('pending')
  expect(ctx.sessionProjections.snapshot(resumed.agent.session).values.modelSelection).toEqual({
    lastUsed: { provider: 'mock', model: 'pending' }, next: { provider: 'mock', model: 'pending' },
  })
  await resumed.dispose()
  await using stored = await ctx.sessionPersistence.open(id, 'read')
  expect((await stored.read()).events.filter(event => event.type === 'model/selection')).toHaveLength(1)
})
