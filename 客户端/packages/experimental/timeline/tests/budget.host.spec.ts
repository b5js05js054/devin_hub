/** A due Timeline report cannot bypass shared Agent request admission. */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished, vi } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { composition } from './composition.ts'

it('records an incomplete report when the shared budget refuses its next ordinary request', async () => {
  const { ctx, root } = await composition(false, { reportsEnabled: true, intervalsMs: [50] }, { maxRequests: 1 })
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => vi.restoreAllMocks())
  const adapter = new MockAdapter([() => { now += 60; return textResponse('Finished work') }, textResponse('must not bypass budget')])
  ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
  const agent = await ctx.agentLoop.create(SessionId('budget-owner'), { provider: 'fixture', model: 'reply' }, { cwd: root })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Work' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  expect(adapter.requests).toHaveLength(1)
  const view = ctx.sessionProjections.snapshot(agent.session).values.timeline
  expect(view?.pendingReports).toEqual([])
  expect(view?.reports).toMatchObject([{ status: 'incomplete', summary: null, intervalMs: 50 }])
  expect(agent.session.snapshotEvents().some(event => event.type === 'subagent/budget' && event.data.action === 'denied')).toBe(true)
}, 30_000)
