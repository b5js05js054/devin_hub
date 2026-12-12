/** Notebook projections use the real file provider, registry, and observation policy. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Worlds from '@deepseek-ai/dsh-execution-world'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import { FsError } from '@deepseek-ai/dsh-fs'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as FsPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import ToolRuntime, { type ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished, vi } from 'vitest'

const file_path = 'analysis.ipynb'
const notebook = {
  nbformat: 4, nbformat_minor: 5, metadata: { kernelspec: { name: 'python3' } },
  cells: [
    { cell_type: 'markdown', id: 'intro', metadata: {}, source: ['# Results\n', 'Historical run'] },
    {
      cell_type: 'code', id: 'compute', metadata: {}, source: ['print(42)\n', '1 / 0'], execution_count: 7,
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['42\n'] },
        { output_type: 'stream', name: 'stderr', text: 'warning\n' },
        { output_type: 'execute_result', execution_count: 7, metadata: {}, data: { 'text/plain': ['42'] } },
        { output_type: 'error', ename: 'ZeroDivisionError', evalue: 'division by zero', traceback: ['Traceback', 'ZeroDivisionError: division by zero'] },
      ],
    },
    { cell_type: 'raw', id: 'raw', metadata: {}, source: '\\alpha' },
  ],
}
const initial = JSON.stringify(notebook)

function text(result: ToolExecutionResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

async function setup(contents = initial, config: ToolFs.Config = {}, readOnly = false) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-notebook-read-'))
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
  await ctx.plugin(FsPolicy)
  const fiber = await ctx.plugin(ToolFs, config)
  const agent = { ctx, session: ctx.sessions.create(SessionId('notebook-read'), { meta: { cwd: dir } }) }
  let serial = 0
  const call = (name: string, args: Record<string, unknown>, owner = agent) => ctx.tools.execute({
    signal: new AbortController().signal, callId: ToolCallId(`notebook-read-${++serial}`), name, arguments: args, agent: owner as never,
  })
  const read = (args: Record<string, unknown> = {}) => call('notebook_read', { file_path, ...args })
  const edit = () => call('notebook_edit', { file_path, edit_mode: 'replace', cell_id: 'compute', new_source: 'pass' })
  return { ctx, dir, path, read, edit, call, agent, fiber, bytes: () => readFile(path, 'utf8') }
}

it('returns selected cell identities, source, counts, and historical stdout/text/errors without changing bytes', async () => {
  const { read, path, bytes, ctx } = await setup()
  const mutation = vi.spyOn(ctx.fs, 'editText')
  const result = await read({ offset: 1, limit: 1 })
  expect(result).toMatchObject({
    isError: false,
    value: {
      path, offset: 1, total_cells: 3, executed: false, truncated: false, next_offset: 2,
      cells: [{
        cell_index: 1, cell_id: 'compute', cell_type: 'code', source: 'print(42)\n1 / 0',
        source_truncated: false, execution_count: 7, outputs_truncated: false,
        outputs: [
          { output_type: 'stream', name: 'stdout', text: '42\n', truncated: false, media: [] },
          { output_type: 'stream', name: 'stderr', text: 'warning\n', truncated: false, media: [] },
          { output_type: 'execute_result', execution_count: 7, text: '42', truncated: false, media: [] },
          { output_type: 'error', text: 'ZeroDivisionError: division by zero\nTraceback\nZeroDivisionError: division by zero', truncated: false, media: [] },
        ],
      }],
    },
  })
  if (result.isError) throw new Error(text(result))
  expect(result.meta).toEqual(result.value)
  expect(text(result)).toContain('Historical notebook contents; cells were not executed. Stored outputs may be stale.')
  expect(text(result)).toContain('Cell 1 (id compute, code)')
  expect(text(result)).toContain('stdout')
  expect(text(result)).toContain('ZeroDivisionError: division by zero')
  expect(text(result)).toContain('offset=2')
  expect(mutation).not.toHaveBeenCalled()
  expect(await bytes()).toBe(initial)
})

it('reads the recorded scenario stored outputs before an observed edit without executing cell source', async () => {
  const scenario = new URL('../../../../snapshots/session/notebook-read/', import.meta.url)
  const contents = await readFile(new URL('workspace/analysis.ipynb', scenario), 'utf8')
  const expected = await readFile(new URL('workspace.expected/analysis.ipynb', scenario), 'utf8')
  const { read, call, bytes, dir } = await setup(contents)
  const result = await read()
  expect(result).toMatchObject({ isError: false, value: {
    executed: false, truncated: false, total_cells: 3, cells: [
      { cell_id: 'intro', cell_type: 'markdown' },
      { cell_id: 'total', execution_count: 3, outputs: [
        { output_type: 'stream', name: 'stdout', text: '42\n' },
        { output_type: 'stream', name: 'stderr', text: 'stored warning\n' },
        { output_type: 'execute_result', text: '42' },
        { output_type: 'error', text: 'ValueError: historical failure\nTraceback (stored)\nValueError: historical failure' },
      ] },
      { cell_id: 'display', outputs: [{ text: 'stored plot', media: [
        { mime_type: 'image/png', encoded_bytes: 92 },
        { mime_type: 'text/html', encoded_bytes: 18 },
      ] }] },
    ],
  } })
  expect(JSON.stringify(result)).not.toContain('iVBORw0KGgoAAAANSUhEUg')
  expect(await bytes()).toBe(contents)
  const edited = await call('notebook_edit', {
    file_path, cell_id: 'total', edit_mode: 'replace', new_source: 'sum([20, 23])',
  })
  expect(edited).toMatchObject({ isError: false, value: { cell_index: 1, cell_id: 'total' } })
  expect(await bytes()).toBe(expected)
  await expect(readFile(join(dir, 'notebook-executed.txt'))).rejects.toMatchObject({ code: 'ENOENT' })

})

it('reads Markdown and raw cells and old v4 cells without allocating ids', async () => {
  const contents = JSON.stringify({ ...notebook, nbformat_minor: 4, cells: [
    { cell_type: 'markdown', metadata: {}, source: '# Old' },
    { cell_type: 'raw', metadata: {}, source: ['raw\n', 'text'] },
    { cell_type: 'code', metadata: {}, source: [], execution_count: null, outputs: [] },
  ] })
  const { read, bytes } = await setup(contents)
  const result = await read()
  if (result.isError) throw new Error(text(result))
  expect(result.value).toMatchObject({ total_cells: 3, cells: [
    { cell_index: 0, cell_type: 'markdown', source: '# Old', outputs: [] },
    { cell_index: 1, cell_type: 'raw', source: 'raw\ntext', outputs: [] },
    { cell_index: 2, cell_type: 'code', source: '', execution_count: null, outputs: [] },
  ] })
  expect(JSON.stringify(result.value)).not.toContain('cell_id')
  expect(await bytes()).toBe(contents)
})

it('returns an empty notebook and allows a cell window ending at the cell count', async () => {
  const { read, path } = await setup(JSON.stringify({ ...notebook, cells: [] }))
  expect(await read()).toMatchObject({
    isError: false, value: { path, offset: 0, total_cells: 0, cells: [], executed: false, truncated: false },
  })
})

it('bounds sources and stored outputs and reports omitted rich data without exposing base64 or metadata', async () => {
  const secret = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'.repeat(100)
  const contents = JSON.stringify({ ...notebook, cells: [{
    ...notebook.cells[1], metadata: { secret: 'private-metadata' }, source: '水🙂'.repeat(100),
    outputs: [
      { output_type: 'display_data', metadata: {}, data: { 'text/plain': 'plot', 'image/png': secret, 'text/html': '<secret-html>' } },
      { output_type: 'stream', name: 'stdout', text: 'output'.repeat(100) },
    ],
  }] })
  const { read } = await setup(contents, { readMaxLineLength: 16 })
  const result = await read()
  expect(result).toMatchObject({ isError: false, value: { truncated: true, cells: [{
    source: '水🙂水🙂水🙂水🙂水🙂水', source_truncated: true, outputs: [
      { text: 'plot', media: [{ mime_type: 'image/png', encoded_bytes: Buffer.byteLength(secret) }, { mime_type: 'text/html', encoded_bytes: 13 }] },
      { text: 'outputoutput', truncated: true },
    ],
  }] } })
  expect(text(result)).toContain('truncated')
  const complete = JSON.stringify(result)
  expect(complete).not.toContain(secret.slice(0, 40))
  expect(complete).not.toContain('private-metadata')
  expect(complete).not.toContain('<secret-html>')
})

it('does not split an emoji between stored source-array chunks at the truncation boundary', async () => {
  const contents = JSON.stringify({ ...notebook, cells: [{ ...notebook.cells[0], source: ['\uD83D', '\uDE42', 'tail'] }] })
  const { read } = await setup(contents, { readMaxLineLength: 1 })
  expect(await read()).toMatchObject({ isError: false, value: { truncated: true, cells: [{ source: '', source_truncated: true }] } })
})

it('caps the complete canonical value, rendered content and metadata including multibyte and wrapper bytes', async () => {
  const contents = JSON.stringify({ ...notebook, cells: Array.from({ length: 40 }, (_, index) => ({
    ...notebook.cells[1], id: `cell-${index}`, source: '水🙂'.repeat(600),
    outputs: Array.from({ length: 40 }, () => ({ output_type: 'stream', name: 'stdout', text: '水🙂'.repeat(600) })),
  })) })
  const { read } = await setup(contents, { readMaxBytes: 2400, readMaxLineLength: 1000 })
  const result = await read()
  expect(result).toMatchObject({ isError: false, value: { truncated: true, cells: [{ cell_index: 0 }] } })
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(2400)
  expect(text(result)).not.toContain('\uFFFD')
})

it('rejects a byte budget that cannot contain the result headers rather than emitting an oversized success', async () => {
  const { read, edit } = await setup(initial, { readMaxBytes: 1 })
  expect(await read()).toMatchObject({ isError: true, error: { info: { code: 'FS_TOO_LARGE' } } })
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
})

it('honors an exact complete-result byte budget', async () => {
  const { read, ctx, fiber } = await setup()
  const first = await read()
  expect(first.isError).toBe(false)
  const exact = Buffer.byteLength(JSON.stringify(first))
  await fiber.dispose()
  await ctx.plugin(ToolFs, { readMaxBytes: exact })
  const again = await read()
  expect(again).toEqual(first)
  expect(Buffer.byteLength(JSON.stringify(again))).toBe(exact)
})

it('includes a newly required truncation footer inside an exact paginated budget', async () => {
  const { read, ctx, fiber } = await setup()
  const page = await read({ limit: 1 })
  expect(page.isError).toBe(false)
  const exact = Buffer.byteLength(JSON.stringify(page))
  await fiber.dispose()
  await ctx.plugin(ToolFs, { readMaxBytes: exact })
  const capped = await read()
  expect(capped).toMatchObject({ isError: false, value: { truncated: true, cells: [{ cell_index: 0 }] } })
  expect(Buffer.byteLength(JSON.stringify(capped))).toBeLessThanOrEqual(exact)
})

it('uses readLimit as the cell default and maximum without changing the text reader', async () => {
  const { read, call } = await setup(initial, { readLimit: 1 })
  expect(await read()).toMatchObject({ isError: false, value: { cells: [{ cell_index: 0 }], next_offset: 1 } })
  expect(await read({ limit: 2 })).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
  const raw = await call('read', { file_path })
  expect(text(raw)).toContain('1: {"nbformat":4')
  expect(text(raw)).toContain('<type>file</type>')
})

it.each([
  { file_path: ' ' }, { file_path: 'wrong.txt' }, { offset: -1 }, { offset: 0.5 },
  { offset: Number.MAX_SAFE_INTEGER + 1 }, { limit: 0 }, { limit: -1 }, { limit: 1.5 },
])('rejects invalid notebook arguments before reading: %j', async (args) => {
  const { read, ctx } = await setup()
  const bytes = vi.spyOn(ctx.fs, 'readBytes')
  expect(await read(args)).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
  expect(bytes).not.toHaveBeenCalled()
})

it('reports an out-of-range cell offset and missing/directory targets without observing a successful read', async () => {
  const { read, dir, edit } = await setup()
  await mkdir(join(dir, 'folder.ipynb'))
  expect(await read({ offset: 4 })).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_FOUND' } } })
  expect(await read({ file_path: 'missing.ipynb' })).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_FOUND' } } })
  expect(await read({ file_path: 'folder.ipynb' })).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_REGULAR_FILE' } } })
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
})

it.each([
  '[]', '{"cells":', initial.replace('"nbformat":4', '"nbformat":3'),
  initial.replace('"nbformat_minor":5', '"nbformat_minor":-1'),
  initial.replace('"cells":', '"cells":[],"cells":'), initial.replace('"id":"compute"', '"id":"intro"'),
  initial.replace('"id":"compute",', ''), initial.replace('"source":["# Results\\n","Historical run"]', '"source":[1]'),
  JSON.stringify({ ...notebook, cells: [{ ...notebook.cells[1], cell_type: 'executable' }] }),
  JSON.stringify({ ...notebook, cells: [{ ...notebook.cells[1], execution_count: 'seven' }] }),
  JSON.stringify({ ...notebook, cells: [{ ...notebook.cells[1], outputs: {} }] }),
  JSON.stringify({ ...notebook, cells: [{ ...notebook.cells[1], outputs: [{ output_type: 'stream', name: 'stdout', text: [1] }] }] }),
  JSON.stringify({ ...notebook, cells: [{ ...notebook.cells[1], outputs: [{ output_type: 'error', ename: 'Error', evalue: 'bad', traceback: [1] }] }] }),
  JSON.stringify({ ...notebook, cells: [{ ...notebook.cells[1], outputs: [{ output_type: 'display_data', data: [], metadata: {} }] }] }),
])('rejects invalid v4 notebooks or stored outputs without establishing an edit observation %#', async (contents) => {
  const { read, edit, bytes } = await setup(contents)
  expect(await read()).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_TEXT' } } })
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
  expect(await bytes()).toBe(contents)
})

it('bounds file acquisition even for unknown or misleading provider sizes', async () => {
  const { read, edit, ctx } = await setup(initial, { readStreamMinSize: 64 })
  const target = await ctx.fs.resolve(file_path)
  const info = await ctx.fs.stat(target)
  if (!info) throw new Error('expected file')
  const stat = ctx.fs.stat.bind(ctx.fs)
  vi.spyOn(ctx.fs, 'stat').mockImplementation((candidate, signal) => candidate.targetKey === target.targetKey
    ? Promise.resolve({ version: info.version, type: info.type }) : stat(candidate, signal))
  const whole = vi.spyOn(ctx.fs, 'readText')
  expect(await read()).toMatchObject({ isError: true, error: { info: { code: 'FS_TOO_LARGE' } } })
  expect(whole).not.toHaveBeenCalled()
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
})

it('authorizes a subsequent notebook edit at the successfully read version but not after an external change', async () => {
  const { read, edit, path, bytes } = await setup()
  expect((await read({ offset: 1, limit: 1 })).isError).toBe(false)
  expect((await edit()).isError).toBe(false)
  const changed: unknown = JSON.parse(await bytes())
  expect(changed).toMatchObject({ cells: [expect.anything(), { source: ['pass'], outputs: [], execution_count: null }, expect.anything()] })
  await writeFile(path, initial)
  expect((await read()).isError).toBe(false)
  await writeFile(path, initial + '\n')
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
  expect(await bytes()).toBe(initial + '\n')
})

it('fails closed if a file changes between stat and bytes, retaining no new observation', async () => {
  const { read, edit, ctx, path, bytes } = await setup()
  const acquire = ctx.fs.readBytes.bind(ctx.fs)
  vi.spyOn(ctx.fs, 'readBytes').mockImplementationOnce(async (...args) => {
    await writeFile(path, initial.replace('print(42)', 'print(99)'))
    return acquire(...args)
  })
  expect(await read()).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
  expect(await bytes()).toContain('print(99)')
})

it('fails closed if the bytes precede a concurrent write even when an earlier read was observed', async () => {
  const { read, edit, ctx, path } = await setup()
  await read()
  const acquire = ctx.fs.readBytes.bind(ctx.fs)
  vi.spyOn(ctx.fs, 'readBytes').mockImplementationOnce(async (...args) => {
    const before = await acquire(...args)
    await writeFile(path, initial + '\n')
    return before
  })
  expect(await read()).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
})

it('fails closed when the target disappears after its bytes were acquired', async () => {
  const { read, ctx, edit } = await setup()
  const stat = ctx.fs.stat.bind(ctx.fs)
  const target = await ctx.fs.resolve(file_path)
  let fileStats = 0
  vi.spyOn(ctx.fs, 'stat').mockImplementation((candidate, signal) => {
    if (candidate.targetKey === target.targetKey && ++fileStats === 2) return Promise.resolve(undefined)
    return stat(candidate, signal)
  })
  expect(await read()).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
})

it('honors read-only and backend denials without requesting broader host access', async () => {
  const { read, edit, ctx, bytes } = await setup(initial, {}, true)
  expect((await read()).isError).toBe(false)
  expect(await edit()).toMatchObject({ isError: true, error: { info: { code: 'FS_SANDBOX_DENIED' } } })
  vi.spyOn(ctx.fs, 'readBytes').mockRejectedValueOnce(new FsError('not allowed here', 'FS_PERMISSION_DENIED'))
  expect(await read()).toMatchObject({ isError: true, error: { info: { code: 'FS_PERMISSION_DENIED' } } })
  expect(await bytes()).toBe(initial)
})

it('registers with read, is concurrency-safe, obeys scoped read denial, and unloads with its owner', async () => {
  const { ctx, read, fiber, agent, call } = await setup()
  expect(ctx.tools.executionMode({ signal: new AbortController().signal, callId: ToolCallId('notebook-safe'), name: 'notebook_read', arguments: { file_path } }))
    .toEqual({ kind: 'parallel' })
  expect(ctx.tools.get('notebook_read')?.presentCall?.({ file_path, offset: 1, limit: 1 })).toEqual({
    card: 'generic', kind: 'read', title: 'Read notebook analysis.ipynb', locations: [{ path: file_path }],
  })
  const scoped = { ...agent }
  let scope!: Scope
  const scopedFiber = await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, scoped) }, { inject: ['tools'] }))
  scope.ctx.tools.restrict({ deny: ['read'] })
  expect(await call('notebook_read', { file_path }, scoped)).toMatchObject({ isError: true })
  expect(ctx.tools.get('notebook_read', scoped)).toBeUndefined()
  await scopedFiber.dispose()
  expect((await read()).isError).toBe(false)
  await fiber.dispose()
  expect(ctx.tools.get('notebook_read')).toBeUndefined()
  await ctx.plugin(ToolFs, { read: false })
  expect(ctx.tools.get('notebook_read')).toBeUndefined()
})
