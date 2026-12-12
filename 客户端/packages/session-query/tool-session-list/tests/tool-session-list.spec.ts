/** Read-only tools expose indexed metadata without opening cold logs. */
import { expect, it, vi } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { listSessions, listWorkspaces } from '../src/list.ts'
import { directory, header, record, setup } from './harness.ts'

it('lists empty Workspaces in registry order, then applies offset and limit', async () => {
  const first = record(await directory(), [], 'First')
  const second = record(await directory(), [], 'Second')
  const { call } = await setup({ workspaces: [['z-workspace', first], ['a-workspace', second]] })
  const rows = [first, second].map((item, i) => ({ workspace_id: i === 0 ? 'z-workspace' : 'a-workspace',
    title: item.title, path: item.path, created_at: item.createdAt, updated_at: item.updatedAt }))
  expect(await call('list_workspace')).toMatchObject({ isError: false, value: rows })
  expect(await call('list_workspace', { limit: 1, offset: 1 })).toMatchObject({ isError: false, value: [rows[1]] })
  expect(await call('list_workspace', { offset: 2 })).toMatchObject({ isError: false, value: [] })
})
it('discovers cold ordinary members through indexed headers, excluding subagents and archived rows without log reads', async () => {
  const cwd = await directory()
  const { call, open, stat, list, read, activate } = await setup({
    headers: [header('z', 1000, { cwd }), header('a', 2000, { cwd }), header('archived', 3000, { cwd }),
      header('child', 4000, { cwd, origin: 'subagent' })],
    workspaces: [['workspace', record(cwd, ['child', 'z', 'a', 'archived'])]], archived: ['archived'],
  })
  expect(await call('list_session', { workspace_id: 'workspace' })).toMatchObject({ isError: false, value: [
    { session_id: 'a', title: null, created_at: '1970-01-01T00:00:02.000Z', updated_at: '1970-01-01T00:00:02.000Z' },
    { session_id: 'z', title: null, created_at: '1970-01-01T00:00:01.000Z', updated_at: '1970-01-01T00:00:01.000Z' },
  ] })
  expect(await call('list_session', { workspace_id: 'workspace', archived: true })).toMatchObject({ isError: false, value: [
    { session_id: 'archived', title: null, created_at: '1970-01-01T00:00:03.000Z', updated_at: '1970-01-01T00:00:03.000Z' },
  ] })
  expect(open).not.toHaveBeenCalled()
  expect(stat).not.toHaveBeenCalled()
  expect(list).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
  expect(activate).not.toHaveBeenCalled()
})
it('reads live and cached titles and human prompt times, orders ties by ID, then paginates the combined corpus', async () => {
  const cold = header('cold', 2000)
  const { ctx, call, open, activate } = await setup({ headers: [cold, header('b', 1000), header('a', 1000)],
    cached: [['cold', { identity: { formatVersion: cold.version, createdAt: 2000, isSeeded: false, inheritedEventCount: SessionLogOffset(0) },
      rows: { title: { ver: 1, seq: -1, val: 'Cached title' }, sessionListMetadata: { ver: 1, seq: -1, val: { blank: false, lastPromptAt: 4000 } } } }]],
  })
  const live = ctx.sessions.create(SessionId('live'), { meta: { createdAt: 1000 } })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(5000)
  live.append('turn/start', { turn: 1 })
  live.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Human input' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
  clock.mockReturnValue(9000)
  live.append('session/title', { title: 'Live title', messageSeqs: [], source: { kind: 'user' } })
  live.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Agent input' }],
    source: { kind: 'agent-message', form: 'relay', senderSessionId: SessionId('sender') } }), { surfaceOp: 'append' })
  clock.mockRestore()
  const result = await call('list_session')
  expect(result).toMatchObject({ isError: false, value: [
    { session_id: 'live', title: 'Live title', updated_at: '1970-01-01T00:00:05.000Z' },
    { session_id: 'cold', title: 'Cached title', updated_at: '1970-01-01T00:00:04.000Z' },
    { session_id: 'a', title: null, updated_at: '1970-01-01T00:00:01.000Z' },
    { session_id: 'b', title: null, updated_at: '1970-01-01T00:00:01.000Z' },
  ] })
  expect(await call('list_session', { limit: 2, offset: 1 })).toMatchObject({ isError: false, value: [
    { session_id: 'cold', title: 'Cached title' }, { session_id: 'a', title: null },
  ] })
  expect(open).not.toHaveBeenCalled()
  expect(activate).not.toHaveBeenCalled()
})

it.each([{ limit: 0 }, { limit: 101 }, { offset: -1 }, { offset: 9007199254740992 }])('rejects invalid pagination before reading registry or persistence (%j)', async (args) => {
  const { ctx, call, list } = await setup()
  const workspaceRead = vi.spyOn(ctx.workspaceRegistry, 'list')
  for (const name of ['list_workspace', 'list_session']) {
    expect(await call(name, args)).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
  }
  expect(workspaceRead).not.toHaveBeenCalled()
  expect(list).not.toHaveBeenCalled()
})
it('rejects an unknown Workspace before querying the corpus', async () => {
  const { call, list } = await setup()
  expect(await call('list_session', { workspace_id: 'unknown' })).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
  expect(list).not.toHaveBeenCalled()
})
it('honors pre-cancelled and in-flight listing cancellation without returning a partial page', async () => {
  const { ctx, call, open } = await setup()
  const abort = new AbortController()
  abort.abort(new Error('cancelled'))
  expect(() => listWorkspaces(ctx, {}, abort.signal)).toThrow('cancelled')
  await expect(listSessions(ctx, {}, abort.signal)).rejects.toThrow('cancelled')
  const pendingAbort = new AbortController()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<Awaited<ReturnType<typeof ctx.sessionQuery.listSessions>>>()
  vi.spyOn(ctx.sessionQuery, 'listSessions').mockImplementationOnce(() => { entered.resolve(undefined); return release.promise })
  const result = call('list_session', {}, pendingAbort.signal)
  await entered.promise
  pendingAbort.abort(new Error('stop listing'))
  release.resolve([])
  expect(await result).toMatchObject({ isError: true })
  expect(open).not.toHaveBeenCalled()
})
it('fails on a corpus query error instead of returning an empty page', async () => {
  const { ctx, call, open } = await setup()
  vi.spyOn(ctx.sessionQuery, 'listSessions').mockRejectedValueOnce(new Error('header index unavailable'))
  expect(await call('list_session')).toMatchObject({ isError: true, error: { message: 'header index unavailable' } })
  expect(open).not.toHaveBeenCalled()
})
it('retains a missing-metadata cold row when no projection cache is mounted', async () => {
  const { call, open } = await setup({ cache: false, headers: [header('uncached', 1000)] })
  expect(await call('list_session')).toMatchObject({ isError: false, value: [{ session_id: 'uncached', title: null,
    created_at: '1970-01-01T00:00:01.000Z', updated_at: '1970-01-01T00:00:01.000Z' }] })
  expect(open).not.toHaveBeenCalled()
})
it('unregisters both discovery tools when its contributing fiber unloads', async () => {
  const { ctx, fiber, call } = await setup()
  await fiber.dispose()
  expect(ctx.tools.schemas().some(schema => ['list_workspace', 'list_session'].includes(schema.name))).toBe(false)
  expect(await call('list_session')).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
})
