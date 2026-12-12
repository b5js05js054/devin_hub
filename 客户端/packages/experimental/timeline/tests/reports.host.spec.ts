/** Interval reports run only through the owning Agent loop and its normal budget. */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, vi } from 'vitest'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { composition } from './composition.ts'

it('records an interval request and accepts its report through the same Agent model and durable tool chain', async () => {
  const { ctx, root } = await composition(false, { reportsEnabled: true, intervalsMs: [50, 200] })
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const agent = await ctx.agentLoop.create(SessionId('report-owner'), { provider: 'fixture', model: 'reply' }, { cwd: root })
  const adapter = new MockAdapter([() => { now += 60; return textResponse('Work finished') }, () => {
    const request = ctx.sessionProjections.snapshot(agent.session).values.timeline?.pendingReports[0]
    return toolCallResponse('report-result', 'timeline_report', { id: request?.id, progress: ['Loader passed'], uncertainties: [], userActions: [] })
  }, textResponse('Report recorded')])
  ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Review the client' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  const value = ctx.sessionProjections.snapshot(agent.session).values.timeline
  expect(value?.reports).toMatchObject([{ intervalMs: 50, summary: { progress: ['Loader passed'], uncertainties: [], userActions: [] }, status: 'completed' }])
  expect(value?.pendingReports).toEqual([])
  expect(agent.session.snapshotEvents().some(event => event.type === 'user/message' && event.data.source.kind === 'timeline-report')).toBe(true)
  expect(adapter.requests).toHaveLength(3)
  expect(adapter.requests.every(request => request.sessionId === agent.id && request.provider === 'fixture' && request.model === 'reply')).toBe(true)
  await ctx.sessions.flush(agent.session)
  await using handle = await ctx.sessionPersistence.open(agent.id, 'read')
  expect((await handle.read()).events.some(event => String(event.type) === 'plugin:timeline/report')).toBe(true)
  vi.restoreAllMocks()
}, 30_000)
