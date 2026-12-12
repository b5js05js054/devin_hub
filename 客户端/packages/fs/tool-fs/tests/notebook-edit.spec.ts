import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Worlds from '@deepseek-ai/dsh-execution-world'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as FsPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished, vi } from 'vitest'

const markdown = { cell_type: 'markdown', id: 'intro', metadata: { tags: ['intro'] }, source: ['# Example\n', 'Results'], attachments: { 'plot.svg': { 'image/svg+xml': '<svg/>' } } }
const code = { cell_type: 'code', id: 'compute', metadata: { tags: ['slow'] }, source: ['x = 40\n', 'x + 2'], execution_count: 7, outputs: [{ output_type: 'execute_result', execution_count: 7, data: { 'text/plain': ['42'] }, metadata: {} }] }
const report = { ...code, id: 'report', source: "print('done')", outputs: [{ output_type: 'stream', name: 'stdout', text: ['done\n'] }] }
const notebook = { cells: [markdown, code, report], metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' } }, nbformat: 4, nbformat_minor: 5 }
const file_path = 'analysis.ipynb'

const initial = JSON.stringify(notebook, null, 1) + '\n'

function readNotebook(text: string) {
  return JSON.parse(text) as { cells: Array<{ id?: string; source: string | string[] }> }
}

async function setup(contents = initial, { withPolicy = true, readOnly = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-notebook-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, file_path)
  await writeFile(path, contents)
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  if (readOnly) {
    await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: dir })
    await ctx.plugin(SandboxedFileSystem, { cwd: dir })
  } else {
    await ctx.plugin(LocalFileSystem, { cwd: dir })
  }
  await ctx.plugin(WorkingDirectory, { defaultDirectory: dir })
  await ctx.plugin(Worlds)
  if (withPolicy) await ctx.plugin(FsPolicy)
  await ctx.plugin(ToolFs)
  const agent = { ctx, session: ctx.sessions.create(SessionId('reader'), { meta: { cwd: dir } }) }
  let serial = 0
  const call = (name: string, args: Record<string, unknown>) => ctx.tools.execute({
    signal: new AbortController().signal, callId: ToolCallId(`notebook-${++serial}`), name, arguments: args, agent: agent as never,
  })
  const read = () => call('read', { file_path })
  const edit = (args: Record<string, unknown>) => call('notebook_edit', { file_path, ...args })
  const bytes = () => readFile(path, 'utf8')
  return { path, read, edit, bytes, ctx, agent, call }
}

it('replaces a code cell by id and clears just that cell’s execution result', async () => {
  const { read, edit, bytes } = await setup()
  expect((await read()).isError).toBe(false)
  const result = await edit({ edit_mode: 'replace', cell_id: 'compute', new_source: 'x = 43\nx' })
  expect(result).toMatchObject({ isError: false, value: { cell_index: 1, cell_id: 'compute' } })
  expect(readNotebook(await bytes())).toEqual({ ...notebook, cells: [markdown, { ...code, source: ['x = 43\n', 'x'], outputs: [], execution_count: null }, report] })
})

it('inserts before an id, appends by index, and deletes by either selector using the committed observations', async () => {
  const { edit, read, bytes } = await setup()
  await read()
  const inserted = await edit({ edit_mode: 'insert', cell_id: 'compute', cell_type: 'markdown', new_source: '## Notes' })
  const appended = await edit({ edit_mode: 'insert', cell_index: 4, cell_type: 'code', new_source: '' })
  const { cells } = readNotebook(await bytes())
  const insertedId = cells[1]?.id
  const appendedId = cells[4]?.id
  expect(insertedId).toMatch(/^[A-Za-z0-9_-]{1,64}$/u)
  expect(appendedId).toMatch(/^[A-Za-z0-9_-]{1,64}$/u)
  expect(inserted).toMatchObject({ isError: false, value: { cell_index: 1, cell_id: insertedId } })
  expect(appended).toMatchObject({ isError: false, value: { cell_index: 4, cell_id: appendedId } })
  expect(cells).toEqual([
    markdown, { cell_type: 'markdown', id: insertedId, metadata: {}, source: ['## Notes'] }, code, report,
    { cell_type: 'code', id: appendedId, metadata: {}, source: [], execution_count: null, outputs: [] },
  ])
  expect(new Set(cells.map(cell => cell.id)).size).toBe(5)
  expect(await edit({ edit_mode: 'delete', cell_index: 4 })).toMatchObject({ isError: false, value: { cell_id: appendedId, cell_index: 4 } })
  expect(await edit({ edit_mode: 'delete', cell_id: insertedId })).toMatchObject({ isError: false, value: { cell_index: 1 } })
  expect(readNotebook(await bytes())).toEqual(notebook)
})

it('retains Markdown attachments and removes fields specific to the former cell type on conversion', async () => {
  const { edit, read, bytes } = await setup()
  await read()
  await edit({ edit_mode: 'replace', cell_id: 'intro', new_source: 'updated' })
  expect(readNotebook(await bytes()).cells[0]).toEqual({ ...markdown, source: ['updated'] })
  await edit({ edit_mode: 'replace', cell_id: 'intro', cell_type: 'code', new_source: 'pass' })
  expect(readNotebook(await bytes()).cells[0]).toEqual({ cell_type: 'code', id: 'intro', metadata: markdown.metadata, source: ['pass'], outputs: [], execution_count: null })
  await edit({ edit_mode: 'replace', cell_id: 'report', cell_type: 'markdown', new_source: 'résumé\n' })
  expect(readNotebook(await bytes()).cells[2]).toEqual({ cell_type: 'markdown', id: 'report', metadata: report.metadata, source: 'résumé\n' })
})

it('deletes the last cell from compact JSON without consuming the array delimiter', async () => {
  const { edit, read, bytes } = await setup(JSON.stringify(notebook))
  await read()
  expect((await edit({ edit_mode: 'delete', cell_index: 2 })).isError).toBe(false)
  expect(await bytes()).toBe(JSON.stringify({ ...notebook, cells: [markdown, code] }))
})

it('retains neighboring raw cells and rejects a raw cell selected for deletion', async () => {
  const raw = { cell_type: 'raw', id: 'formula', metadata: { format: 'text/latex' }, source: '\\alpha' }
  const contents = JSON.stringify({ ...notebook, cells: [raw, code] })
  const { read, edit, bytes } = await setup(contents)
  await read()
  const refused = await edit({ edit_mode: 'delete', cell_id: 'formula' })
  expect(refused.isError && refused.error.message).toContain('unsupported type "raw"')
  expect(await bytes()).toBe(contents)
  expect((await edit({ edit_mode: 'replace', cell_id: 'compute', new_source: 'pass' })).isError).toBe(false)
  expect(readNotebook(await bytes()).cells[0]).toEqual(raw)
})

it('returns a file error for missing and directory notebook paths', async () => {
  const { ctx, edit, path, bytes } = await setup(initial, { withPolicy: false })
  const read = vi.spyOn(ctx.fs, 'readText')
  await mkdir(join(path, '..', 'folder.ipynb'))
  const args = { edit_mode: 'delete', cell_index: 0 }
  expect(await edit({ ...args, file_path: 'absent.ipynb' })).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_FOUND' } } })
  expect(await edit({ ...args, file_path: 'folder.ipynb' })).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_REGULAR_FILE' } } })
  expect(read).not.toHaveBeenCalled()
  expect(await bytes()).toBe(initial)
})

it('edits an old empty notebook by position without upgrading its version or allocating IDs', async () => {
  const { edit, read, bytes } = await setup(JSON.stringify({ ...notebook, nbformat_minor: 4, cells: [] }))
  await read()
  expect(await edit({ edit_mode: 'insert', cell_index: 0, cell_type: 'markdown', new_source: 'first' })).toMatchObject({ isError: false, value: { cell_index: 0 } })
  expect(readNotebook(await bytes())).toEqual({ ...notebook, nbformat_minor: 4, cells: [{ cell_type: 'markdown', metadata: {}, source: ['first'] }] })
  await edit({ edit_mode: 'replace', cell_index: 0, new_source: '' })
  expect(readNotebook(await bytes()).cells[0]?.source).toEqual([])
  await edit({ edit_mode: 'delete', cell_index: 0 })
  expect(readNotebook(await bytes()).cells).toEqual([])
})

it('preserves unrelated JSON literals, UTF-8 BOM, and CRLF when changing one cell', async () => {
  const marker = '"x": 900719925474099312345678901234567890, "y": -0, "z": 1.00e-18, "escaped": "\\u6c34"'
  const literal = initial.replace('"kernelspec":', `${marker}, "kernelspec":`).replace('"report"', '"report", "extra": {' + marker + '}').replaceAll('\n', '\r\n')
  const { edit, read, bytes } = await setup('\uFEFF' + literal)
  await read()
  expect((await edit({ edit_mode: 'replace', cell_index: 1, new_source: 'new\r\nsource' })).isError).toBe(false)
  const actual = await bytes()
  expect(actual[0]).toBe('\uFEFF')
  expect(actual.match(/(?<!\r)\n/g)).toBeNull()
  expect(actual.split(marker)).toHaveLength(3)
  expect(readNotebook(actual.slice(1)).cells[1]?.source).toEqual(['new\r\n', 'source'])
})

it.each([
  { edit_mode: 'delete' },
  { edit_mode: 'delete', cell_id: 'intro', cell_index: 0 },
  { edit_mode: 'delete', cell_index: -1 },
  { edit_mode: 'delete', cell_index: 1.5 },
  { edit_mode: 'delete', cell_index: 3 },
  { edit_mode: 'delete', cell_id: 'missing' },
  { edit_mode: 'replace', cell_index: 3, new_source: '' },
  { edit_mode: 'replace', cell_index: 0 },
  { edit_mode: 'insert', cell_index: 0, new_source: '' },
  { edit_mode: 'insert', cell_index: 4, cell_type: 'code', new_source: '' },
  { edit_mode: 'delete', cell_index: 0, new_source: '' },
  { edit_mode: 'delete', cell_index: 0, cell_type: 'code' },
  { edit_mode: 'delete', cell_index: 0, file_path: 'wrong.txt' },
])('rejects invalid edit $edit_mode $cell_index $cell_id before writing', async (args) => {
  const { read, edit, bytes, ctx } = await setup()
  await read()
  const mutate = vi.spyOn(ctx.fs, 'editText')
  expect((await edit(args)).isError).toBe(true)
  expect(mutate).not.toHaveBeenCalled()
  expect(await bytes()).toBe(initial)
})

it.each([
  '[]', '{"x":', initial.replace('"cells"', '/* comment */ "cells"'), initial.replace('"nbformat": 4,', '"nbformat": 3,'), initial.replace('"nbformat_minor": 5', '"nbformat_minor": 5,'),
  initial.replace('"compute"', '"intro"'), initial.replace('"compute"', '"bad id"'), initial.replace('"id": "compute",', ''),
  initial.replace('"cells":', '"cells": [], "cells":'), initial.replace('"source":', '"sour\\u0063e": [], "source":'),
  JSON.stringify({ ...notebook, cells: [{ ...markdown, source: [10] }] }),
])('rejects malformed, ambiguous and unsupported notebooks without modifying the input %#', async (contents) => {
  const { edit, read, bytes } = await setup(contents)
  await read()
  expect((await edit({ edit_mode: 'delete', cell_index: 0 })).isError).toBe(true)
  expect(await bytes()).toBe(contents)
})

it('requires an observation and rejects stale content before parsing or mutating it', async () => {
  const { edit, read, bytes, ctx, path } = await setup()
  const mutate = vi.spyOn(ctx.fs, 'editText')
  const args = { edit_mode: 'delete', cell_id: 'intro' }
  expect(await edit(args)).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
  expect(await edit(args)).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
  await read()
  await writeFile(path, 'external edit')
  expect(await edit(args)).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
  expect(mutate).not.toHaveBeenCalled()
  expect(await bytes()).toBe('external edit')
})

it('enforces the calling session’s read-only filesystem policy and refuses unapproved widening', async () => {
  const { ctx, edit, read, bytes, path } = await setup(initial, { readOnly: true })
  expect((await read()).isError).toBe(false)
  const mutation = vi.spyOn(ctx.fs, 'editText')
  const args = { edit_mode: 'delete', cell_id: 'compute' }
  const refused = await edit(args)
  expect(refused).toMatchObject({ isError: true, error: { info: { code: 'FS_SANDBOX_DENIED' } } })
  expect(refused.isError && refused.error.message).toContain('read-only')
  expect(mutation.mock.calls[0]?.[4]).toEqual({ mode: 'read-only', workspaceRoot: join(path, '..'), sessionId: 'reader' })
  const widened = await edit({ ...args, sandbox_permissions: 'workspace-write', justification: 'Change this notebook cell.' })
  expect(widened.isError && widened.error.message).toContain('approval')
  expect(mutation).toHaveBeenCalledTimes(1)
  expect(await bytes()).toBe(initial)
})

it('uses a provider version guard against an intervening write even without an observation plugin', async () => {
  const { edit, ctx, bytes, path } = await setup(initial, { withPolicy: false })
  const readText = ctx.fs.readText.bind(ctx.fs)
  vi.spyOn(ctx.fs, 'readText').mockImplementationOnce(async (...args) => {
    const original = await readText(...args)
    await writeFile(path, 'concurrent update')
    return original
  })
  expect(await edit({ edit_mode: 'delete', cell_index: 0 })).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
  expect(await bytes()).toBe('concurrent update')
})
