/** Atomic task hierarchy updates and weighted progress. */
import { z } from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { TimelineTask, TaskStatus } from './types.ts'

const status = z.enum(['pending', 'active', 'paused', 'blocked', 'done', 'retired'])
const done = z.tuple([z.number().nonnegative(), z.number().positive()])
/** Durable records validate their complete fields before replay. */
export const taskSchema = z.object({
  id: z.string().trim().min(1).max(80), parent: z.string().min(1).max(80).nullable(),
  title: z.string().trim().min(1).max(120), description: z.string().max(320), status, done,
  timeShare: z.number().positive(), note: z.string().max(400), details: z.string().max(4000),
  history: z.array(z.object({ at: z.number(), status, done, note: z.string(), details: z.string() }).strict()),
  createdAt: z.number(), updatedAt: z.number(),
}).strict()
const patch = taskSchema.omit({ history: true, createdAt: true, updatedAt: true }).partial().required({ id: true }).strict()

/**
 * Validate and apply one complete patch batch without changing the previous tree.
 * @param previous - last committed task records.
 * @param input - model JSON patches.
 * @param at - commit time in epoch milliseconds.
 * @param limit - configured maximum entries per tree.
 * @returns the validated complete task list with revision history.
 */
export function patchTasks(previous: readonly TimelineTask[], input: unknown, at: number, limit: number): TimelineTask[] {
  const patches = z.array(patch).min(1).max(limit).parse(input)
  const tasks = new Map(previous.map(task => [task.id, task]))
  const seen = new Set<string>()
  for (const change of patches) {
    if (seen.has(change.id)) throw new HarnessError(`Duplicate task ${change.id}`, 'TIMELINE_INVALID_TASK')
    seen.add(change.id)
    const before = tasks.get(change.id)
    const progress = change.done ?? before?.done ?? [0, 1]
    if (progress[0] > progress[1]) throw new HarnessError('Completed units cannot exceed total units.', 'TIMELINE_INVALID_TASK')
    const state: TaskStatus = change.status ?? before?.status ?? (progress[0] === progress[1] ? 'done' : progress[0] > 0 ? 'active' : 'pending')
    const task = taskSchema.parse({ id: change.id, parent: change.parent === undefined ? before?.parent ?? null : change.parent,
      title: change.title ?? before?.title, description: change.description ?? before?.description ?? '', status: state,
      done: state === 'done' ? [progress[1], progress[1]] : progress, timeShare: change.timeShare ?? before?.timeShare ?? 1,
      note: change.note ?? before?.note ?? '', details: change.details ?? before?.details ?? '',
      createdAt: before?.createdAt ?? at, updatedAt: at,
      history: [...before?.history ?? [], { at, status: state, done: state === 'done' ? [progress[1], progress[1]] : progress,
        note: change.note ?? '', details: change.details ?? before?.details ?? '' }] })
    if (task.status === 'pending' && task.done[0] !== 0) throw new HarnessError('Pending tasks cannot contain completed work.', 'TIMELINE_INVALID_TASK')
    tasks.set(task.id, task)
  }
  if (tasks.size > limit) throw new HarnessError(`At most ${limit} tasks per tree.`, 'TIMELINE_LIMIT')
  for (const task of tasks.values()) {
    const ancestors = new Set([task.id])
    let parent = task.parent
    while (parent !== null) {
      if (ancestors.has(parent)) throw new HarnessError('Task tree contains a cycle.', 'TIMELINE_INVALID_TASK')
      ancestors.add(parent)
      const found = tasks.get(parent)
      if (found === undefined) throw new HarnessError(`Unknown parent ${parent}`, 'TIMELINE_INVALID_TASK')
      parent = found.parent
    }
  }
  return [...tasks.values()]
}

/**
 * Calculate weighted completion from leaves; subdividing a task preserves its sibling weight.
 * @param tasks - validated acyclic task records.
 * @returns the completed fraction, or zero for an empty tree.
 */
export function treeProgress(tasks: readonly TimelineTask[]): number {
  const groups = new Map<string | null, TimelineTask[]>()
  for (const task of tasks) {
    if (task.status === 'retired') continue
    const group = groups.get(task.parent) ?? []
    group.push(task); groups.set(task.parent, group)
  }
  const measure = (parent: string | null): number => {
    const children = groups.get(parent) ?? []
    const weight = children.reduce((sum, child) => sum + child.timeShare, 0)
    if (weight === 0) return 0
    return children.reduce((sum, child) => sum + child.timeShare * (groups.has(child.id)
      ? measure(child.id) : child.status === 'done' ? 1 : child.done[0] / child.done[1]), 0) / weight
  }
  return measure(null)
}
