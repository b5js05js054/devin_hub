/** Recorded file-tool observations retain exact bytes and the filesystem's mutation versions. */
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { expect, it, onTestFinished } from 'vitest'
import * as WorkspaceChanges from '../src/index.ts'
import { startTurn, endTurn, settle, toolCall } from './support.ts'

it('keeps distinct before-images for two completed turns with their actual writer versions', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'checkpoint-history-')))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(cwd, { recursive: true, force: true }) })
  const file = join(cwd, 'notes.txt')
  await writeFile(file, 'α\r\noriginal')
  await ctx.plugin(SessionStore)
  await ctx.plugin(LocalFileSystem, { cwd })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(WorkspaceChanges)
  const session = ctx.sessions.create(SessionId('checkpoint-history'), { meta: { cwd } })
  const target = await ctx.fs.resolve(file)
  const versions = [(await ctx.fs.stat(target))!.version]
  for (const [index, text] of ['one\n', 'two'].entries()) {
    const turn = index + 1
    startTurn(session, turn)
    const actor = { agent: { session, id: session.id }, name: 'write' }
    await ctx.waterfall('tools/pre-execute', actor as never, () => Promise.resolve(undefined as never))
    await ctx.waterfall('fs/write-intent', target, actor, () => undefined)
    const { version } = await ctx.fs.writeText(target, text, { kind: 'replaceIfVersion', version: versions[index]! })
    ctx.emit('fs/observed', target, { kind: 'present', version }, actor)
    versions.push(version)
    toolCall(session, turn, 'write', { file_path: file })
    endTurn(session, turn)
    await settle(ctx, session)
  }
  expect(await readFile(file, 'utf8')).toBe('two')
  const turns = ctx.workspaceChanges.checkpoints?.(session.id)
  expect(turns?.map(entry => entry.turn)).toEqual([1, 2])
  for (const [index, turn] of turns!.entries()) {
    expect(turn.files).toMatchObject([{ path: 'notes.txt', beforeVersion: versions[index], afterVersion: versions[index + 1], writer: session.id }])
    expect(await ctx.workspaceChanges.checkpointText?.(session.id, turn.seq, 0, new AbortController().signal))
      .toBe(index === 0 ? 'α\r\noriginal' : 'one\n')
    expect(await ctx.workspaceChanges.checkpointText?.(session.id, turn.seq, 0, new AbortController().signal, 'after'))
      .toBe(index === 0 ? 'one\n' : 'two')
  }
}, 45_000)
