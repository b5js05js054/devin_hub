/** Optional Timeline task tools: append complete tree records through the existing Session writer. */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import { timelineProjection } from './projection.ts'
import { patchTasks, treeProgress } from './tasks.ts'
import { installReports } from './reports.ts'
import type { TimelineTree } from './types.ts'
export type * from './types.ts'

/** Bounded task snapshots; reports remain disabled unless explicitly enabled. */
export interface Config { maxTasks: number; maxTrees: number; maxRecordBytes: number; reportsEnabled: boolean; intervalsMs: number[]; maxReports: number }
/** Deployment-owned limits for tree writes. */
export const Config: Schema<Config> = Schema.object({
  maxTasks: Schema.natural().min(1).default(1000), maxTrees: Schema.natural().min(1).default(32),
  maxRecordBytes: Schema.natural().min(1).default(2 * 1024 * 1024), reportsEnabled: Schema.boolean().default(false),
  intervalsMs: Schema.array(Schema.natural().min(1)).default([900000, 3600000, 14400000]),
  maxReports: Schema.natural().min(1).default(1000),
})
/** Loader identity. */
export const name = 'timeline'
/** Required Host services. */
export const inject = ['agents', 'sessions', 'sessionProjections', 'tools']

const output = { schema: { type: 'object', additionalProperties: false, properties: { content: { type: 'string', required: true } } } as const,
  render: (_args: unknown, value: { content: string }) => [{ type: 'text' as const, text: value.content }] }

/**
 * Register durable task tools and the single Timeline projection for this plugin lifetime.
 * @param ctx - Host context with tool execution and Session persistence.
 * @param config - validated deployment limits.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.intervalsMs.length === 0 || config.intervalsMs.some((value, index) => index > 0 && value <= (config.intervalsMs[index - 1] ?? 0)))
    throw new HarnessError('intervalsMs must be strictly increasing.', 'TIMELINE_CONFIG')
  ctx.sessionProjections.register(timelineProjection)
  installReports(ctx, config)
  const stateOf = (session: Parameters<typeof ctx.sessionProjections.snapshot>[0]) => {
    const state = ctx.sessionProjections.stateOf(session, 'timeline')
    if (state === undefined) throw new HarnessError('Timeline projection is unavailable.', 'TIMELINE_UNAVAILABLE')
    return state
  }
  const save = async (session: Parameters<typeof stateOf>[0], tree: TimelineTree, callId: string): Promise<void> => {
    const data = { version: 1 as const, tree, callId }
    if (Buffer.byteLength(JSON.stringify(data), 'utf8') > config.maxRecordBytes) throw new HarnessError('Tree exceeds maxRecordBytes.', 'TIMELINE_LIMIT')
    appendPluginRecord(session, 'plugin:timeline/tree', data)
    if (!(await ctx.sessions.flush(session))) throw new HarnessError('Timeline requires durable Session persistence.', 'TIMELINE_PERSISTENCE')
  }
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'timeline_tree', description: 'Start a task tree for the goal, or select a saved tree. Add tasks with timeline_tasks.',
    parameters: { action: { type: 'string', enum: ['start', 'select'], required: true }, id: { type: 'string' },
      title: { type: 'string' }, description: { type: 'string' } }, output,
    async execute(args, exec) {
      if (exec.agent === undefined) throw new HarnessError('Timeline requires an Agent.', 'TIMELINE_AGENT')
      const session = exec.agent.session
      const state = stateOf(session)
      if (!state.calls.includes(exec.callId)) {
        let tree: TimelineTree
        if (args.action === 'start') {
          if (state.view.trees.length >= config.maxTrees) throw new HarnessError('Tree limit reached.', 'TIMELINE_LIMIT')
          tree = { id: `tree-${createHash('sha256').update(exec.callId).digest('hex').slice(0, 24)}`,
            title: z.string().trim().min(1).max(120).parse(args.title), description: z.string().max(320).parse(args.description ?? ''),
            tasks: [], progress: 0, createdAt: Date.now() }
        } else {
          const found = state.view.trees.find(value => value.id === args.id)
          if (found === undefined) throw new HarnessError('Unknown task tree.', 'TIMELINE_TREE_NOT_FOUND')
          tree = found
        }
        exec.signal.throwIfAborted()
        await save(session, tree, exec.callId)
      }
      return { content: JSON.stringify(stateOf(session).view) }
    }, presentCall: args => ({ card: 'generic', title: 'Timeline task tree', kind: 'other', rawInput: args.title ?? args.id }),
  })), 'timeline: tree tool')
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'timeline_tasks', description: 'Patch tasks atomically. Use parent IDs for hierarchy, timeShare for sibling weights, done:[completed,total] for progress. Omitted tasks remain unchanged.',
    parameters: { tree: { type: 'string' }, tasks: { type: 'array', items: { type: 'json' }, required: true } }, output,
    async execute(args, exec) {
      if (exec.agent === undefined) throw new HarnessError('Timeline requires an Agent.', 'TIMELINE_AGENT')
      const session = exec.agent.session
      const state = stateOf(session)
      if (!state.calls.includes(exec.callId)) {
        const tree = state.view.trees.find(value => value.id === (args.tree ?? state.view.activeTreeId))
        if (tree === undefined) throw new HarnessError('Start or select a task tree first.', 'TIMELINE_TREE_NOT_FOUND')
        const tasks = patchTasks(tree.tasks, args.tasks, Date.now(), config.maxTasks)
        exec.signal.throwIfAborted()
        await save(session, { ...tree, tasks, progress: treeProgress(tasks) }, exec.callId)
      }
      return { content: JSON.stringify(stateOf(session).view) }
    }, presentCall: args => ({ card: 'generic', title: 'Timeline task update', kind: 'other', rawInput: args.tree }),
  })), 'timeline: task tool')
  for (const operation of ['timeline_read', 'timeline_pull'] as const) ctx.effect(() => ctx.tools.register(defineTool({
    name: operation, description: operation === 'timeline_read' ? 'Read saved Timeline trees, report history and pending intervals.' : 'Read unfinished leaf tasks from the selected task tree, including blockers.',
    parameters: { tree: { type: 'string' } }, output,
    async execute(args, exec) {
      if (exec.agent === undefined) throw new HarnessError('Timeline requires an Agent.', 'TIMELINE_AGENT')
      const view = stateOf(exec.agent.session).view
      if (operation === 'timeline_read') return { content: JSON.stringify(args.tree === undefined ? view : view.trees.find(tree => tree.id === args.tree)) }
      const tree = view.trees.find(value => value.id === (args.tree ?? view.activeTreeId))
      const tasks = tree?.tasks ?? []
      const parents = new Set(tasks.map(task => task.parent))
      return { content: JSON.stringify(tasks.filter(task => !parents.has(task.id) && task.status !== 'done' && task.status !== 'retired')) }
    }, presentCall: args => ({ card: 'generic', title: 'Timeline plan', kind: 'other', rawInput: args.tree }),
  })), `timeline: ${operation}`)
}
