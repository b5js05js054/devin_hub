/** User preview, confirmation and conflict reporting against files in a private workspace. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import SessionStore from '@deepseek-ai/dsh-session'
import type { TurnCheckpoint } from '@deepseek-ai/dsh-workspace-changes/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openWorkspace, signal, type Harness } from './harness.ts'

let harness: Harness
beforeEach(async () => { harness = await openWorkspace('dsh-checkpoint-'); await harness.ctx.plugin(SessionStore) })
afterEach(async () => { await harness.ctx.fiber.dispose(); await harness.dispose() })

async function twoTurns() {
  const { scope, workspace, ctx } = harness
  ctx.sessions.create(scope.sessionId, { meta: { cwd: workspace } })
  const path = join(workspace, 'notes.txt')
  await writeFile(path, 'α\r\noriginal')
  const service = harness.endpoint()
  const turns: TurnCheckpoint[] = []
  const before = new Map<string, string>()
  for (const [index, text] of ['first\n', 'second'].entries()) {
    const version = (await service.stat(scope, path, signal())).version
    before.set((index + 10) + '/0', await readFile(path, 'utf8'))
    const outcome = await service.write(scope, path, text, version, signal())
    before.set((index + 10) + '/0/after', text)
    turns.push({ seq: index + 10, turn: index + 1, time: 100 + index, total: 1,
      files: [{ path: 'notes.txt', beforeVersion: version, afterVersion: outcome.version, writer: scope.sessionId }] })
  }
  ctx.provide('workspaceChanges', { checkpoints: () => turns, checkpointText: async (_id, seq, index, _signal, side) => before.get(seq + '/' + index + (side === 'after' ? '/after' : '')),
    summary: () => undefined, diff: async () => undefined })
  return { service, scope, path, turns, before }
}

it('previews all affected files from the selected turn and writes exactly that before-image on confirmation', async () => {
  const { service, scope, path } = await twoTurns()
  expect((await service.listCheckpoints?.(scope, signal()))?.checkpoints.map(item => item.turn)).toEqual([2, 1])
  const preview = await service.previewCheckpoint(scope, 10, signal())
  expect(preview.files).toMatchObject([{ path: 'notes.txt', action: 'restore', currentBytes: 6, targetBytes: 12 }])
  expect(await readFile(path, 'utf8')).toBe('second')
  expect(preview.token).toBeTruthy()
  const result = await service.confirmCheckpoint(scope, preview.token!, signal())
  expect(result).toMatchObject({ status: 'applied', files: [{ path: 'notes.txt', action: 'restored' }] })
  expect(await readFile(path, 'utf8')).toBe('α\r\noriginal')
  expect((await service.listCheckpoints(scope, signal())).lastResult).toEqual(result)
})

it('previews another retained checkpoint after a successful restore while still rejecting an unrelated disk version', async () => {
  const { service, scope, path } = await twoTurns()
  const original = await service.previewCheckpoint(scope, 10, signal())
  await service.confirmCheckpoint(scope, original.token!, signal())
  const next = await service.previewCheckpoint(scope, 11, signal())
  expect(next.files).toMatchObject([{ path: 'notes.txt', action: 'restore' }])
  await service.confirmCheckpoint(scope, next.token!, signal())
  expect(await readFile(path, 'utf8')).toBe('first\n')
  await writeFile(path, 'outside edit')
  expect(await service.previewCheckpoint(scope, 10, signal())).toMatchObject({ files: [{ action: 'conflict' }] })
  expect(await readFile(path, 'utf8')).toBe('outside edit')
})

it('restores a file previously rewound when the selected checkpoint is later than its last write', async () => {
  const { service, scope, path, turns, before } = await twoTurns()
  const separate = join(harness.workspace, 'separate.txt')
  await writeFile(separate, 'before one')
  const version = (await service.stat(scope, separate, signal())).version
  const written = await service.write(scope, separate, 'after one', version, signal())
  const turn = turns[0]!
  turns[0] = { ...turn, total: 2, files: [...turn.files, { path: 'separate.txt', writer: scope.sessionId, beforeVersion: version, afterVersion: written.version }] }
  before.set('10/1', 'before one')
  before.set('10/1/after', 'after one')
  const first = await service.previewCheckpoint(scope, 10, signal())
  expect((await service.confirmCheckpoint(scope, first.token!, signal())).status).toBe('applied')
  expect(await readFile(separate, 'utf8')).toBe('before one')
  const second = await service.previewCheckpoint(scope, 11, signal())
  expect(second.files.map(file => file.path)).toContain('separate.txt')
  expect((await service.confirmCheckpoint(scope, second.token!, signal())).status).toBe('applied')
  expect(await readFile(separate, 'utf8')).toBe('after one')
  expect(await readFile(path, 'utf8')).toBe('first\n')
})

it('refuses a changed checkpoint source on confirmation and returns the same result on retry', async () => {
  const { service, scope, path, before } = await twoTurns()
  const preview = await service.previewCheckpoint(scope, 10, signal())
  before.set('10/0', 'a different retained source')
  const result = await service.confirmCheckpoint(scope, preview.token!, signal())
  expect(result).toMatchObject({ status: 'blocked', files: [{ action: 'conflict' }] })
  expect(await readFile(path, 'utf8')).toBe('second')
  expect(await service.confirmCheckpoint(scope, preview.token!, signal())).toEqual(result)
})

it.each(['before', 'between'] as const)('preserves an outside edit %s guarded writes and reports each file', async timing => {
  const { service, scope, path, turns, before } = await twoTurns()
  const other = join(harness.workspace, 'other.txt')
  await writeFile(other, 'other original')
  const first = await service.stat(scope, other, signal())
  const edited = await service.write(scope, other, 'other changed', first.version, signal())
  const turn = turns[1]!
  before.set('11/1', 'other original')
  turns[1] = { ...turn, total: 2, files: [...turn.files, { path: 'other.txt', writer: scope.sessionId, beforeVersion: first.version, afterVersion: edited.version }] }
  const preview = await service.previewCheckpoint(scope, 10, signal())
  if (timing === 'before') await writeFile(other, 'my external file')
  else {
    const write = service.write.bind(service)
    vi.spyOn(service, 'write').mockImplementationOnce(async (...args) => {
      const saved = await write(...args)
      await writeFile(other, 'my external file')
      return saved
    })
  }
  const result = await service.confirmCheckpoint(scope, preview.token!, signal())
  expect(result.status).toBe(timing === 'before' ? 'blocked' : 'partial')
  expect(result.files.map(file => file.action)).toEqual([timing === 'before' ? 'skipped' : 'restored', 'conflict'])
  expect(await readFile(path, 'utf8')).toBe(timing === 'before' ? 'second' : 'α\r\noriginal')
  expect(await readFile(other, 'utf8')).toBe('my external file')
  expect((await service.listCheckpoints(scope, signal())).lastResult).toEqual(result)
})

it('keeps the newer preview when two views request different turns concurrently', async () => {
  const { service, scope, path } = await twoTurns()
  const waiting = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const read = service.readBytes.bind(service)
  vi.spyOn(service, 'readBytes').mockImplementationOnce(async (...args) => {
    waiting.resolve()
    await resume.promise
    return read(...args)
  })
  const first = service.previewCheckpoint(scope, 10, signal())
  await waiting.promise
  const current = await service.previewCheckpoint(scope, 11, signal())
  resume.resolve()
  await first.catch(() => undefined)
  expect((await service.confirmCheckpoint(scope, current.token!, signal())).status).toBe('applied')
  expect(await readFile(path, 'utf8')).toBe('first\n')
})

it('refuses a restore when the live Session disappears during the write path lookup', async () => {
  const { service, scope, path } = await twoTurns()
  const preview = await service.previewCheckpoint(scope, 10, signal())
  const write = service.write.bind(service)
  vi.spyOn(service, 'write').mockImplementationOnce(async (...args) => {
    const resolve = harness.ctx.fs.resolve.bind(harness.ctx.fs)
    vi.spyOn(harness.ctx.fs, 'resolve').mockImplementationOnce(async (...target) => {
      const entry = await resolve(...target)
      vi.spyOn(harness.ctx.sessions, 'get').mockReturnValue(undefined)
      return entry
    })
    return write(...args)
  })
  expect(await service.confirmCheckpoint(scope, preview.token!, signal())).toMatchObject({ status: 'blocked', files: [{ action: 'denied' }] })
  expect(await readFile(path, 'utf8')).toBe('second')
})

it('never adopts an outside edit published before the writer returns its observed version', async () => {
  const { service, scope, path } = await twoTurns()
  const preview = await service.previewCheckpoint(scope, 10, signal())
  const write = service.write.bind(service)
  vi.spyOn(service, 'write').mockImplementationOnce(async (...args) => {
    await write(...args)
    await writeFile(path, 'outside writer')
    return service.stat(scope, path, signal())
  })
  const result = await service.confirmCheckpoint(scope, preview.token!, signal())
  expect(result.files[0]?.action).toBe('failed')
  expect((await service.previewCheckpoint(scope, 11, signal())).files[0]?.action).toBe('conflict')
  expect(await readFile(path, 'utf8')).toBe('outside writer')
})

it('checks the Session permission again after preview and refuses a stale confirmation', async () => {
  const { service, scope, path } = await twoTurns()
  const old = await service.previewCheckpoint(scope, 10, signal())
  const active = await service.previewCheckpoint(scope, 11, signal())
  await expect(service.confirmCheckpoint(scope, old.token!, signal())).rejects.toMatchObject({ code: 'gateway/bad-request' })
  vi.spyOn(harness.ctx.sandboxPolicy, 'resolve').mockReturnValue({ mode: 'read-only', workspaceRoot: harness.workspace })
  expect(await service.confirmCheckpoint(scope, active.token!, signal())).toMatchObject({ status: 'blocked', files: [{ action: 'denied' }] })
  expect(await readFile(path, 'utf8')).toBe('second')
})

