/** Cooperative interval reporting on the owning Agent loop, never an auxiliary LLM client. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage, HarnessError, type ContextFormed } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { summarySchema } from './projection.ts'
import type { Config } from './index.ts'
import type { ReportRequest, TimelineState } from './types.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** A durable report request claimed through normal Agent admission. */
    'timeline-report': { readonly kind: 'timeline-report'; readonly reportIds: readonly string[] } & ContextFormed
  }
}

/**
 * Schedule at safe active-turn checkpoints and accept reports through guarded tool execution.
 * @param ctx - injected Agent, Session, projection and tool services.
 * @param config - report cadence and retention limits; disabled makes no requests.
 */
export function installReports(ctx: Context, config: Config): void {
  const stateOf = (session: Parameters<typeof ctx.sessionProjections.snapshot>[0]): TimelineState => {
    const state = ctx.sessionProjections.stateOf(session, 'timeline')
    if (state === undefined) throw new HarnessError('Timeline projection is unavailable.', 'TIMELINE_UNAVAILABLE')
    return state
  }
  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    if (!config.reportsEnabled) return
    const session = agent.session
    const state = stateOf(session)
    const now = Date.now()
    const due = config.intervalsMs.filter(interval => now - (state.lastEnds[String(interval)] ?? state.turnStartedAt) >= interval
      && !state.view.pendingReports.some(request => request.intervalMs === interval))
    if (due.length === 0) return
    signal.throwIfAborted()
    const requests: ReportRequest[] = due.map(intervalMs => ({ id: `report-${randomUUID()}`, intervalMs,
      start: state.lastEnds[String(intervalMs)] ?? state.turnStartedAt, end: now, turn }))
    for (const request of requests) appendPluginRecord(session, 'plugin:timeline/report-request', { version: 1, request })
    agent.steer(createUserMessage({ source: { kind: 'timeline-report', form: 'notice', summary: 'A Timeline interval report is due.', reportIds: requests.map(request => request.id) },
      content: [{ type: 'text', text: 'Write a factual Timeline report for each requested interval using timeline_report. Report progress, uncertainties, and user actions supported by the logged work. Do not invent completed work.\n' + JSON.stringify(requests) }] }))
    await ctx.sessions.flush(session)
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle') return
    const pending = stateOf(agent.session).view.pendingReports
    for (const request of pending) appendPluginRecord(agent.session, 'plugin:timeline/report', {
      version: 1, report: { ...request, status: 'incomplete', summary: null, createdAt: Date.now() }, maxReports: config.maxReports,
    })
  })
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'timeline_report', description: 'Submit a factual summary for a pending Timeline report ID. This request uses the same Agent model and shared budget as the work.',
    parameters: { id: { type: 'string', required: true }, progress: { type: 'array', items: { type: 'string' }, required: true },
      uncertainties: { type: 'array', items: { type: 'string' }, required: true }, userActions: { type: 'array', items: { type: 'string' }, required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { id: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: `Saved Timeline report ${value.id}.` }] },
    async execute(args, exec) {
      if (exec.agent === undefined) throw new HarnessError('A report needs its owning Agent.', 'TIMELINE_AGENT')
      const session = exec.agent.session
      const state = stateOf(session)
      const request = state.view.pendingReports.find(value => value.id === args.id)
      if (request === undefined) {
        if (state.view.reports.some(value => value.id === args.id && value.status === 'completed')) return { id: args.id }
        throw new HarnessError('This report ID is not pending in this Session.', 'TIMELINE_REPORT_NOT_FOUND')
      }
      const summary = summarySchema.parse({ progress: args.progress, uncertainties: args.uncertainties, userActions: args.userActions })
      exec.signal.throwIfAborted()
      appendPluginRecord(session, 'plugin:timeline/report', { version: 1, report: { ...request, status: 'completed', summary, createdAt: Date.now() }, maxReports: config.maxReports })
      await ctx.sessions.flush(session)
      return { id: request.id }
    }, presentCall: args => ({ card: 'generic', title: 'Timeline report', kind: 'other', rawInput: args.id }),
  })), 'timeline: report submission')
}
