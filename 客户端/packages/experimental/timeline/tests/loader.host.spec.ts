/** Durable task-tree behavior through a real Loader and tool execution path. */
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import { composition } from './composition.ts'

it('stores a complete weighted task tree and restores its hierarchy and progress from JSONL', async () => {
  const { ctx, root } = await composition()
  const agent = await ctx.agentLoop.create(SessionId('timeline-owner'), { provider: 'fixture', model: 'reply' }, { cwd: root })
  const execute = (name: string, args: object, call: string) => ctx.tools.execute({ name, arguments: args, callId: ToolCallId(call), agent, signal: new AbortController().signal })
  const started = await execute('timeline_tree', { action: 'start', title: 'Review client', description: 'Complete the migration' }, 'tree-start')
  expect(started.isError, JSON.stringify(started)).toBe(false)
  const before = ctx.sessionProjections.snapshot(agent.session).values.timeline
  expect(before?.activeTreeId).toEqual(expect.any(String))
  const tree = before?.activeTreeId
  const tasks = await execute('timeline_tasks', { tree, tasks: [
    { id: 'migration', parent: null, title: 'Migration', description: 'Host and client', timeShare: 1 },
    { id: 'host', parent: 'migration', title: 'Host', status: 'done', done: [1, 1], timeShare: 3, details: 'Loader passed', note: 'Implemented and tested' },
    { id: 'client', parent: 'migration', title: 'Client', status: 'pending', done: [0, 1], timeShare: 1 },
  ] }, 'tasks-write')
  expect(tasks.isError, JSON.stringify(tasks)).toBe(false)
  const value = ctx.sessionProjections.snapshot(agent.session).values.timeline
  expect(value?.trees[0]).toMatchObject({ title: 'Review client', progress: 0.75, tasks: [
    { id: 'migration', parent: null, title: 'Migration' },
    { id: 'host', parent: 'migration', status: 'done', details: 'Loader passed', timeShare: 3 },
    { id: 'client', parent: 'migration', status: 'pending', timeShare: 1 },
  ] })
  await ctx.sessions.flush(agent.session)
  await using handle = await ctx.sessionPersistence.open(agent.id, 'read')
  const stored = await handle.read()
  const restored = Session.create(SessionId('timeline-replay'), stored.events)
  expect(ctx.sessionProjections.snapshot(restored).values.timeline).toEqual(value)
}, 30_000)
