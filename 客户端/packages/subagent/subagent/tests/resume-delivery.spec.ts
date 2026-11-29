/** Result delivery belongs to the activation created by the first admitted cold resume. */
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { expect, it } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import Subagents, { type SubagentRunEndInfo } from '../src/index.ts'
import { queueHostSubagentPrompt } from '../src/internal.ts'
import { mountLocalActivations } from './local-activation.ts'
import { TestSessionQuery } from './test-session-query.ts'

it.each([
  ['ordinary send', 'caller', 1],
  ['queue', 'caller', 1],
  ['caller', 'ordinary send', 0],
  ['caller', 'queue', 0],
] as const)('keeps the result recipient when %s cold-resumes a child before %s', async (first, second, expectedNotices) => {
  const ctx = new Context()
  await mountLocalActivations(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(TestSessionQuery)
  await ctx.plugin(Subagents)
  await ctx.plugin(Spawn, { providerName: 'spawn' })
  const reply = 'Reviewed the sample.'
  ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('Ready.'), textResponse(reply), textResponse(reply)]))
  const parent = await ctx.agentLoop.create(SessionId('parent'), { provider: 'mock', model: 'mock' })
  const signal = new AbortController().signal
  const { childId, result } = await ctx.subagents.startActivation({
    provider: 'spawn', label: 'review', delivery: 'caller', signal,
    request: { parent, prompt: [{ type: 'text', text: 'Prepare the sample.' }] },
  })
  await result

  const release = Promise.withResolvers<void>()
  const ends: SubagentRunEndInfo[] = []
  ctx.on('subagent/end', info => { ends.push(info) })
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    if (agent === parent) return { kind: 'reject' }
    await release.promise
    return next()
  })
  const send = (via: typeof first) => {
    const content = [{ type: 'text' as const, text: via }]
    if (via === 'queue') return queueHostSubagentPrompt(ctx.subagents, parent, childId, content, { kind: 'user' }, signal)
    const options = via === 'caller' ? { signal, resumeDelivery: 'caller' as const } : { signal }
    return ctx.subagents.sendMessage(parent, childId, content, options)
  }
  try {
    const [firstId, secondId] = await Promise.all([send(first), send(second)])
    expect(firstId).not.toBe(secondId)
  } finally {
    release.resolve()
  }
  await ctx.subagents.waitForChildren(parent)
  expect(ends).toMatchObject([{ id: childId, stopReason: 'completed', lastAssistantMessage: [{ text: reply }] }])
  const notices = parent.session.snapshotEvents().flatMap(event => event.type === 'agent/inbox/spliced'
    ? event.data.inserted.filter(message => message.source.kind === 'subagent-settled') : [])
  expect(notices).toHaveLength(expectedNotices)
  if (expectedNotices === 1) expect(notices[0]?.content).toContainEqual({ type: 'text', text: reply })
})
