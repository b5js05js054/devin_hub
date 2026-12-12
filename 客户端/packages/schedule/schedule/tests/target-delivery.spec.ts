/** Explicit task destinations and revisions survive restart without replacing legacy rules. */
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { SessionId } from '@deepseek-ai/dsh-session'
import { agentFor, harness } from './harness.ts'

const cleanup: (() => Promise<void>)[] = []

it('tracks archive admission at the actual reused target after retargeting', async () => {
  const { ctx, service } = await harness(); cleanup.push(() => ctx.fiber.dispose())
  const first = agentFor(ctx, 'archive-original'); const second = agentFor(ctx, 'archive-target')
  const task = await service.createManual({ title: 'Target', prompt: 'Check', after_seconds: 600, target: { kind: 'session', sessionId: first.id } })
  const [record] = await service.list({ sessionId: task.sessionId })
  await service.update({ sessionId: task.sessionId, id: task.id, expected: record!, expectedRevision: 1, target: { kind: 'session', sessionId: second.id } })
  expect(await ctx.waterfall('workspace/session-activity', { sessionId: second.id }, async () => [])).toMatchObject([{ kind: 'schedule' }])
  await ctx.parallel('workspace/session-stop', { sessionId: second.id })
  expect(await service.catalog()).toEqual([])
})

it('creates a distinct Session per recurring delivery and never reuses a completed receipt destination', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  const test = await harness(); cleanup.push(() => test.ctx.fiber.dispose())
  const ids: string[] = []
  test.ctx.provide('workspaceRegistry', { get: () => ({ path: process.cwd() }), archivedSessionIds: [] } as never)
  test.ctx.sessionPersistence.stat = async () => undefined
  test.ctx.sessionController.create = async (request) => {
    if (request.sessionId === undefined) throw new Error('identity must be reserved')
    ids.push(request.sessionId)
    const agent = agentFor(test.ctx, request.sessionId); test.resolve.mockResolvedValue({ agent })
    return { sessionId: request.sessionId }
  }
  await test.service.createManual({ title: 'Fresh', prompt: 'Check', every_seconds: 60, target: { kind: 'new', workspaceId: WorkspaceId('work') } })
  await vi.advanceTimersByTimeAsync(120_000)
  expect(ids).toHaveLength(2)
  expect(new Set(ids).size).toBe(2)
  const task = (await test.service.catalog())[0]!
  const history = await test.service.history({ id: task.id, sessionId: task.sessionId, limit: 10 })
  if (!('records' in history)) throw new Error(history.code)
  expect(history.records.map(record => record.targetSessionId)).toEqual(ids.toReversed())
})
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); vi.useRealTimers() })

it('creates a reserved reusable destination only when due and saves the actual receipt target', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  const test = await harness()
  cleanup.push(() => test.ctx.fiber.dispose())
  const destinations: string[] = []
  test.ctx.provide('workspaceRegistry', { get: () => ({ id: WorkspaceId('work'), path: process.cwd() }), archivedSessionIds: [] } as never)
  test.ctx.sessionController.create = async (request) => {
    const id = request.sessionId ?? SessionId(`created-${destinations.length}`)
    destinations.push(id)
    const agent = agentFor(test.ctx, id)
    test.resolve.mockResolvedValue({ agent })
    return { sessionId: id }
  }
  test.ctx.sessionPersistence.stat = async () => undefined
  const task = await test.service.createManual({ title: 'Check', prompt: 'Release', every_seconds: 60,
    target: { kind: 'new_once', workspaceId: WorkspaceId('work') } })
  expect(destinations).toEqual([])
  await vi.advanceTimersByTimeAsync(60_000)
  const saved = (await test.service.catalog())[0]!
  expect(saved.lastDelivery?.targetSessionId).toBe(task.sessionId)
  expect(destinations).toEqual([task.sessionId])
  expect(saved.kind).toBe('every')
})

it('keeps a reserved new-once destination through an ordinary content edit', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  const test = await harness(); cleanup.push(() => test.ctx.fiber.dispose())
  const original = agentFor(test.ctx, 'before-retarget')
  const destinations: string[] = []
  test.ctx.provide('workspaceRegistry', { get: () => ({ path: process.cwd() }), archivedSessionIds: [] } as never)
  test.ctx.sessionPersistence.stat = async () => undefined
  test.ctx.sessionController.create = async (request) => {
    if (request.sessionId === undefined) throw new Error('identity must be reserved')
    destinations.push(request.sessionId)
    const agent = agentFor(test.ctx, request.sessionId); test.resolve.mockResolvedValue({ agent })
    return { sessionId: request.sessionId }
  }
  const created = await test.service.createManual({ title: 'Before', prompt: 'Check', after_seconds: 60,
    target: { kind: 'session', sessionId: original.id } })
  const expected = (await test.service.list({ sessionId: created.sessionId }))[0]!
  await test.service.update({ sessionId: created.sessionId, id: created.id, expected, expectedRevision: 1,
    target: { kind: 'new_once', workspaceId: WorkspaceId('work') } })
  await test.service.update({ sessionId: created.sessionId, id: created.id, expected, expectedRevision: 2, title: 'After' })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(destinations).toHaveLength(1)
  expect(destinations[0]).not.toBe(original.id)
  expect((await test.service.catalog())[0]?.lastDelivery?.targetSessionId).toBe(destinations[0])
})

it('refuses a stale target-only draft without overwriting a concurrent edit', async () => {
  const { ctx, service } = await harness()
  cleanup.push(() => ctx.fiber.dispose())
  const first = agentFor(ctx, 'first'); const second = agentFor(ctx, 'second')
  const task = await service.createManual({ title: 'Check', prompt: 'Release', after_seconds: 600,
    target: { kind: 'session', sessionId: first.id } })
  const expected = await service.list({ sessionId: task.sessionId })
  const changed = await service.update({ sessionId: task.sessionId, id: task.id, expected: expected[0]!, expectedRevision: 1,
    target: { kind: 'session', sessionId: second.id } })
  expect(changed).toMatchObject({ updated: true })
  const stale = await service.update({ sessionId: task.sessionId, id: task.id, expected: expected[0]!, expectedRevision: 1,
    title: 'Stale title' })
  expect(stale).toMatchObject({ code: 'schedule_conflict' })
  expect((await service.catalog())[0]).toMatchObject({ title: 'Check', target: { kind: 'session', sessionId: second.id } })
})
