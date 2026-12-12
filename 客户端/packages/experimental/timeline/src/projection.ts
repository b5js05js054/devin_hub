/** Whole-value task and report projection; browser consumers never scan the log. */
import { z } from 'zod'
import { pluginRecordOf } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { taskSchema } from './tasks.ts'
import type { TimelineState } from './types.ts'

/** Serialized complete task tree. */
export const treeSchema = z.object({ id: z.string().min(1), title: z.string().min(1), description: z.string(),
  tasks: z.array(taskSchema), progress: z.number().min(0).max(1), createdAt: z.number() }).strict()
/** An admitted report interval has no independent model request. */
export const requestSchema = z.object({ id: z.string().min(1), intervalMs: z.number().positive(), start: z.number(), end: z.number(), turn: z.number().int().positive() }).strict()
/** Structured factual report text. */
export const summarySchema = z.object({ progress: z.array(z.string().trim().min(1).max(600)).min(1).max(8),
  uncertainties: z.array(z.string().trim().min(1).max(600)).max(8), userActions: z.array(z.string().trim().min(1).max(600)).max(8) }).strict()
const reportSchema = requestSchema.extend({ status: z.enum(['completed', 'incomplete']), summary: summarySchema.nullable(), createdAt: z.number() }).strict()
/** Public view validated by projection transport. */
export const viewSchema = z.object({ trees: z.array(treeSchema), activeTreeId: z.string().nullable(),
  reports: z.array(reportSchema), pendingReports: z.array(requestSchema) }).strict()
const treeRecord = z.object({ version: z.literal(1), tree: treeSchema, callId: z.string() }).strict()
const requestRecord = z.object({ version: z.literal(1), request: requestSchema }).strict()
const reportRecord = z.object({ version: z.literal(1), report: reportSchema, maxReports: z.number().int().positive() }).strict()
/** Replay committed trees and report windows; inherited branches keep trees but no reports. */
export const timelineProjection: Required<ProjectionDefinition<'timeline'>> = {
  key: 'timeline', stateVersion: 2,
  stateSchema: z.object({ view: viewSchema, calls: z.array(z.string()), inherited: z.number().int().nonnegative(),
    activeTurn: z.number().nullable(), turnStartedAt: z.number(), lastEnds: z.record(z.string(), z.number()) }).strict(),
  init: (_header, inherited) => ({ view: { trees: [], activeTreeId: null, reports: [], pendingReports: [] },
    calls: [], inherited, activeTurn: null, turnStartedAt: 0, lastEnds: {} }),
  apply: (state: TimelineState, event) => {
    const record = pluginRecordOf(event)
    if (record?.type === 'plugin:timeline/tree') {
      const parsed = treeRecord.safeParse(record.data)
      if (!parsed.success) return state
      const { tree, callId } = parsed.data
      const trees = [...state.view.trees]
      const index = trees.findIndex(value => value.id === tree.id)
      if (index === -1) trees.push(tree); else trees[index] = tree
      return { ...state, view: { ...state.view, trees, activeTreeId: tree.id }, calls: [...state.calls.slice(-63), callId] }
    }
    if (event.seq < state.inherited) return state
    if (event.type === 'turn/start') return { ...state, activeTurn: event.data.turn, turnStartedAt: event.time }
    if (event.type === 'turn/end') return { ...state, activeTurn: null }
    if (record?.type === 'plugin:timeline/report-request') {
      const parsed = requestRecord.safeParse(record.data)
      if (!parsed.success || state.view.pendingReports.some(value => value.id === parsed.data.request.id)) return state
      return { ...state, view: { ...state.view, pendingReports: [...state.view.pendingReports, parsed.data.request] } }
    }
    if (record?.type === 'plugin:timeline/report') {
      const parsed = reportRecord.safeParse(record.data)
      if (!parsed.success) return state
      const { report, maxReports } = parsed.data
      return { ...state, lastEnds: { ...state.lastEnds, [String(report.intervalMs)]: report.end },
        view: { ...state.view, pendingReports: state.view.pendingReports.filter(value => value.id !== report.id),
          reports: [...state.view.reports.filter(value => value.id !== report.id), report].slice(-maxReports) } }
    }
    return state
  },
  wire: { viewSchema, view: state => state.view },
}
