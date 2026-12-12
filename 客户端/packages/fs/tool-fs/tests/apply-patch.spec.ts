/** Real Loader composition for selectable patch tools, observation guards, and truthful failures. */
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Worlds from '@deepseek-ai/dsh-execution-world'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import { FsError } from '@deepseek-ai/dsh-fs'
import { parsePatch } from '@deepseek-ai/dsh-fs-patch'
import * as FsPolicy from '@deepseek-ai/dsh-fs-observation-policy'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import { applyEditTool } from '../src/edit.ts'
import { FsSandboxController } from '../src/sandbox.ts'

const owners: { ctx: Context; dir: string }[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const { ctx, dir } of owners.splice(0)) { await ctx.fiber.dispose(); await rm(dir, { recursive: true, force: true }) }
})
function patch(...body: string[]): string { return ['*** Begin Patch', ...body, '*** End Patch'].join('\n') }
function update(path: string, before = 'old', after = 'new'): string { return ['*** Update File: ' + path, '@@', '-' + before, '+' + after].join('\n') }
async function setup(config: Record<string, unknown> = { editTool: 'apply_patch' }, confined = false) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-patch-loader-'))
  const ctx = new Context()
  owners.push({ ctx, dir })
  ctx.baseUrl = pathToFileURL(dir).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, systemPrompt: SystemPrompt, tools: ToolRuntime,
    filesystem: confined ? SandboxedFileSystem : LocalFileSystem, observations: FsPolicy, fileTools: ToolFs,
    workingDirectory: WorkingDirectory, worlds: Worlds, sandboxPolicy: SandboxPolicy, sessions: SessionStore, projections: SessionProjections })
  const configPath = join(dir, 'cordis.yml')
  await writeFile(configPath, [
    '- name: cordis:sessions', '- name: cordis:projections',
    '- name: cordis:systemPrompt', '- name: cordis:tools',
    ...(confined ? ['- name: cordis:sandboxPolicy', '  config: { mode: read-only }'] : []),
    '- name: cordis:filesystem', '  config: ' + JSON.stringify({ cwd: dir }),
    '- name: cordis:workingDirectory', '  config: ' + JSON.stringify({ defaultDirectory: dir }),
    '- name: cordis:worlds', '- name: cordis:observations', '- name: cordis:fileTools', '  config: ' + JSON.stringify(config), '',
  ].join('\n'))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const unloaded = [...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)
  expect(unloaded.map(entry => entry.options.name)).toEqual([])
  const session = ctx.sessions.create(SessionId('patch-session'), { meta: { cwd: dir } })
  let counter = 0
  const call = (name: string, args: unknown) => ctx.tools.execute({ signal: new AbortController().signal,
    callId: ToolCallId(`patch-${++counter}`), name, arguments: args, agent: { session, ctx } as never })
  return { ctx, dir, call }
}

it.each([
  { config: {}, edit: true, apply: false, notebook: true },
  { config: { editTool: 'apply_patch' }, edit: false, apply: true, notebook: true },
  { config: { edit: false, editTool: 'apply_patch' }, edit: false, apply: false, notebook: false },
])('selects only one text editor through Loader: $config', async ({ config, edit, apply, notebook }) => {
  const t = await setup(config)
  expect(t.ctx.tools.get('edit') !== undefined).toBe(edit)
  expect(t.ctx.tools.get('apply_patch') !== undefined).toBe(apply)
  expect(t.ctx.tools.get('notebook_edit') !== undefined).toBe(notebook)
})

it('loads and applies add/update/delete/move while retaining CRLF and observation versions', async () => {
  const t = await setup()
  await writeFile(join(t.dir, 'a'), '\uFEFFold\r\n')
  await writeFile(join(t.dir, 'delete'), 'remove\n')
  await t.call('read', { file_path: 'a' })
  await t.call('read', { file_path: 'delete' })
  const result = await t.call('apply_patch', { input: patch(update('a'), '*** Add File: created', '+hello',
    '*** Delete File: delete', '*** Update File: a', '*** Move to: moved', '@@', '-new', '+last') })
  expect(result).toMatchObject({ isError: false, value: { phase: 'commit', cancelled: false,
    operations: [{ status: 'completed' }, { status: 'completed' }, { status: 'completed' }, { status: 'completed' }] } })
  expect(await readFile(join(t.dir, 'moved'), 'utf8')).toBe('\uFEFFlast\r\n')
  expect(await readFile(join(t.dir, 'created'), 'utf8')).toBe('hello\n')
  await expect(readFile(join(t.dir, 'a'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(t.dir, 'delete'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await t.call('apply_patch', { input: patch(update('moved', 'last', 'again'), update('created', 'hello', 'next')) })).isError).toBe(false)
  expect(await readFile(join(t.dir, 'moved'), 'utf8')).toBe('\uFEFFagain\r\n')
  expect(await readFile(join(t.dir, 'created'), 'utf8')).toBe('next\n')
})

it('rejects an unread file before any change and does not treat preflight reads as observation', async () => {
  const t = await setup()
  await writeFile(join(t.dir, 'a'), 'old\n')
  const result = await t.call('apply_patch', { input: patch('*** Add File: created', '+first', update('a')) })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'FS_NOT_OBSERVED' } } })
  await expect(readFile(join(t.dir, 'created'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(t.dir, 'a'), 'utf8')).toBe('old\n')
  expect(await t.call('apply_patch', { input: patch(update('a')) })).toMatchObject({ isError: true })
})

it('preflights all hunks and leaves earlier files byte-identical on a later mismatch', async () => {
  const t = await setup()
  await writeFile(join(t.dir, 'a'), 'old\r\n')
  await writeFile(join(t.dir, 'b'), 'other\n')
  await t.call('read', { file_path: 'a' }); await t.call('read', { file_path: 'b' })
  const result = await t.call('apply_patch', { input: patch(update('a'), update('b')) })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'FS_PATCH_MISMATCH' } } })
  expect(result.content[0]).toHaveProperty('text')
  expect(result.content[0]?.type === 'text' && result.content[0].text).toContain('patch line 7')
  expect(await readFile(join(t.dir, 'a'), 'utf8')).toBe('old\r\n')
  expect(await readFile(join(t.dir, 'b'), 'utf8')).toBe('other\n')
})

it('fails stale before matching and rereading authorizes retry', async () => {
  const t = await setup()
  await writeFile(join(t.dir, 'a'), 'old\n'); await t.call('read', { file_path: 'a' })
  await writeFile(join(t.dir, 'a'), 'external\n')
  expect(await t.call('apply_patch', { input: patch(update('a')) })).toMatchObject({ isError: true, error: { info: { code: 'FS_STALE_VERSION' } } })
  await t.call('read', { file_path: 'a' })
  expect((await t.call('apply_patch', { input: patch(update('a', 'external', 'ok')) })).isError).toBe(false)
  expect(await readFile(join(t.dir, 'a'), 'utf8')).toBe('ok\n')
})

it('retains structured completed/failed/skipped effects when a later provider mutation fails', async () => {
  const t = await setup()
  const local = t.ctx.fs
  const write = local.writeText.bind(local)
  vi.spyOn(local, 'writeText').mockImplementation(async (target, ...args) => {
    if (target.displayPath === join(t.dir, 'denied')) throw new FsError('destination denied', 'FS_PERMISSION_DENIED')
    return write(target, ...args)
  })
  const result = await t.call('apply_patch', { input: patch('*** Add File: first', '+one', '*** Add File: denied', '+two', '*** Add File: last', '+three') })
  expect(result).toMatchObject({ isError: false, value: { operations: [
    { status: 'completed' }, { status: 'failed', code: 'FS_PERMISSION_DENIED' }, { status: 'skipped' },
  ] }, meta: { stopped: true } })
  expect(result.content[0]?.type === 'text' && result.content[0].text).toContain('Patch stopped after 1 of 3 operations.')
  expect(await readFile(join(t.dir, 'first'), 'utf8')).toBe('one\n')
  await expect(readFile(join(t.dir, 'denied'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(t.dir, 'last'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it.each(['apply_patch', 'edit', 'write'])('enforces scoped %s denial at execution without modifying files', async (denied) => {
  const t = await setup()
  if (denied === 'edit') {
    // Another global editor may coexist while a preset selects patch editing.
    await t.ctx.plugin(Object.assign((ctx: Context) => { applyEditTool(ctx, new FsSandboxController(ctx)) },
      { inject: ['tools', 'fs', 'systemPrompt'] }))
  }
  const key = {}
  let scope!: ReturnType<typeof createScope>
  await t.ctx.plugin(Object.assign((ctx: Context) => { scope = createScope(ctx, key) }, { inject: ['tools'] }))
  scope.ctx.tools.restrict({ deny: [denied] })
  const result = await t.ctx.tools.execute({ signal: new AbortController().signal, callId: ToolCallId('restricted'),
    name: 'apply_patch', arguments: { input: patch('*** Add File: denied', '+no') }, agent: key as never })
  expect(result.isError).toBe(true)
  await expect(readFile(join(t.dir, 'denied'))).rejects.toMatchObject({ code: 'ENOENT' })
  await scope.dispose()
})

it('fences patch/update/delete/move through the provider even for direct callers', async () => {
  const t = await setup(undefined, true)
  await writeFile(join(t.dir, 'a'), 'old\n')
  const source = await t.ctx.fs.resolve('a'); const destination = await t.ctx.fs.resolve('b')
  const [operation] = parsePatch(patch(update('a')))
  if (operation?.kind !== 'update') throw new Error('Expected update')
  await expect(t.ctx.fs.patchText(source, operation.hunks)).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
  await expect(t.ctx.fs.deleteFile(source)).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
  await expect(t.ctx.fs.moveFile(source, destination, {})).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
  expect(await readFile(join(t.dir, 'a'), 'utf8')).toBe('old\n')
  await expect(readFile(join(t.dir, 'b'))).rejects.toMatchObject({ code: 'ENOENT' })
  const result = await t.call('apply_patch', { input: patch('*** Add File: b', '+no') })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'FS_SANDBOX_DENIED' } } })
})

it('returns an empty patch confirmation and a structured syntax refusal without effects', async () => {
  const t = await setup()
  expect(await t.call('apply_patch', { input: patch() })).toMatchObject({ isError: false,
    value: { phase: 'commit', cancelled: false, operations: [], affectedPaths: [] },
    content: [{ type: 'text', text: 'Success. No operations in patch.' }] })
  expect(await t.call('apply_patch', { input: 'not a patch' })).toMatchObject({ isError: true,
    error: { info: { code: 'PATCH_SYNTAX' } } })
})

it('retains a partial move destination and stops before the next file', async () => {
  const t = await setup()
  await writeFile(join(t.dir, 'a'), 'old\n')
  await t.call('read', { file_path: 'a' })
  const local = t.ctx.fs as LocalFileSystem
  local.internals.inspectTemp = async () => { await writeFile(join(t.dir, 'a'), 'external\n') }
  const result = await t.call('apply_patch', { input: patch('*** Update File: a', '*** Move to: b', '@@', '-old', '+new', '*** Add File: last', '+later') })
  expect(result).toMatchObject({ isError: false, value: { operations: [
    { status: 'failed', code: 'FS_STALE_VERSION', changes: [{ path: join(t.dir, 'b'), after: 'new\n' }] }, { status: 'skipped' },
  ], affectedPaths: [join(t.dir, 'b')] }, meta: { stopped: true } })
  expect(result.content[0]?.type === 'text' && result.content[0].text).toContain('was written; source')
  expect(await readFile(join(t.dir, 'a'), 'utf8')).toBe('external\n')
  expect(await readFile(join(t.dir, 'b'), 'utf8')).toBe('new\n')
  await expect(readFile(join(t.dir, 'last'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('reports unknown instead of claiming rollback after an I/O failure with a changed target', async () => {
  const t = await setup()
  const fs = t.ctx.fs
  const write = fs.writeText.bind(fs)
  vi.spyOn(fs, 'writeText').mockImplementation(async (...args) => {
    await write(...args)
    throw new FsError('connection lost after publication', 'FS_IO_ERROR')
  })
  const result = await t.call('apply_patch', { input: patch('*** Add File: first', '+one', '*** Add File: last', '+two') })
  expect(result).toMatchObject({ isError: false, value: { operations: [
    { status: 'unknown', code: 'FS_IO_ERROR' }, { status: 'skipped' },
  ] }, meta: { stopped: true } })
  expect(result.content[0]?.type === 'text' && result.content[0].text).toContain('re-read the affected files')
  expect(await readFile(join(t.dir, 'first'), 'utf8')).toBe('one\n')
  await expect(readFile(join(t.dir, 'last'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('removes patch registration and guidance when the Loader entry unloads', async () => {
  const t = await setup()
  const fileTools = [...t.ctx.loader.entries()].find(entry => entry.options.name === 'cordis:fileTools')
  expect(fileTools?.fiber).toBeDefined()
  await fileTools!.fiber!.dispose()
  expect(t.ctx.tools.get('apply_patch')).toBeUndefined()
  const assembled = await t.ctx.systemPrompt.assemble()
  expect(assembled.sections.find(section => section.name === 'tool:apply_patch')).toBeUndefined()
  expect(await t.call('apply_patch', { input: patch('*** Add File: after-dispose', '+no') }))
    .toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
  await expect(readFile(join(t.dir, 'after-dispose'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps completed effects when a later native filesystem call rejects with errno', async () => {
  const t = await setup()
  const local = t.ctx.fs as LocalFileSystem
  local.internals.inspectTemp = async ({ stagingDir }) => {
    if (stagingDir.includes('.denied.')) throw Object.assign(new Error('native permission denied'), { code: 'EACCES', errno: -13 })
  }
  const result = await t.call('apply_patch', { input: patch('*** Add File: first', '+one', '*** Add File: denied', '+two', '*** Add File: last', '+three') })
  expect(result).toMatchObject({ isError: false, value: { operations: [
    { status: 'completed' }, { status: 'failed', code: 'FS_PERMISSION_DENIED' }, { status: 'skipped' },
  ] }, meta: { stopped: true } })
  expect(await readFile(join(t.dir, 'first'), 'utf8')).toBe('one\n')
  await expect(readFile(join(t.dir, 'denied'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(t.dir, 'last'))).rejects.toMatchObject({ code: 'ENOENT' })
})
