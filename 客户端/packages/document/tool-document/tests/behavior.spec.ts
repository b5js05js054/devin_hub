/** Current tool executor, filesystem authority, attachments, and Agent lifecycle for document operations. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import { FsError } from '@deepseek-ai/dsh-fs'
import { LlmAdapter, ToolCallId, type GenerateOptions, type LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as ToolSkill from '@deepseek-ai/dsh-tool-skill'
import OfficeKit, { OfficeKitError } from '@deepseek-ai/dsh-office-kit'
import * as ToolDocument from '../src/index.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
class Adapter extends LlmAdapter {
  constructor(private readonly image: boolean) { super() }
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, inputModalities: this.image ? ['text', 'image'] : ['text'] })
  }
  override async *stream(_options: GenerateOptions) { yield { type: 'finish' as const, reason: { kind: 'stop' as const } } }
}

async function setup(image = true) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-document-tools-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(SkillRegistry)
  ctx.skills.register({ name: 'office', description: 'Office', content: 'Use Office tools.', source: 'runtime' })
  await ctx.plugin(ToolSkill)
  await ctx.plugin(OfficeKit, { outputDirectory: join(root, 'outputs') })
  await ctx.plugin(LocalAttachmentStore, { dshHome: root })
  const fiber = await ctx.plugin(ToolDocument)
  const loop = await mountAgentLoopTestHarness(ctx)
  ctx.llm.registerAdapter(['fixture'], new Adapter(image))
  const agent = await loop.create(SessionId('document-behavior'), { provider: 'fixture', model: 'model' }, { cwd: root })
  const input = join(root, 'input.xlsx')
  await writeFile(input, 'original workbook')
  const call = (name: string, args: object, signal = new AbortController().signal) => ctx.tools.execute({
    name, arguments: args, callId: ToolCallId(name), agent, signal,
  })
  const activate = () => call('skill', { name: 'office' })
  return { ctx, root, agent, input, call, activate, fiber }
}

it('returns durable images with locations and a recalculated temporary workbook without altering input', async () => {
  const h = await setup()
  await h.activate()
  vi.spyOn(h.ctx.officeKit, 'renderImages').mockResolvedValue({ renderer: 'libreoffice', pageCount: 1, dpi: 144,
    images: [{ png: PNG, width: 1, height: 1, sheet: 'Data', range: 'A1:B2' }], missingFonts: ['Absent Serif'] })
  const rendered = await h.call('document_render', { input: h.input, sheet: 'Data', range: 'A1:B2' })
  expect(rendered).toMatchObject({ isError: false, value: { operation: 'render', pageCount: 1,
    images: [{ sheet: 'Data', range: 'A1:B2', width: 1, height: 1 }] }, meta: { path: h.input } })
  expect(rendered.content.filter(block => block.type === 'image')).toHaveLength(1)
  expect(JSON.stringify(rendered.content)).toContain('Absent Serif')
  const output = join(h.root, 'outputs', 'calculated.xlsx')
  await mkdir(join(h.root, 'outputs'), { recursive: true })
  await writeFile(output, 'refreshed formula caches')
  vi.spyOn(h.ctx.officeKit, 'recalculate').mockResolvedValue({ path: output, bytes: 24, missingFonts: [] })
  const recalculated = await h.call('document_recalculate', { input: h.input, format: 'xlsx' })
  expect(recalculated).toMatchObject({ isError: false, value: { operation: 'recalculate', file: output, format: 'xlsx' }, meta: { file: output } })
  expect(await readFile(h.input, 'utf8')).toBe('original workbook')
})

it('requires source content authority again before the service can answer from cache', async () => {
  const h = await setup()
  await h.activate()
  const convert = vi.spyOn(h.ctx.officeKit, 'convertTo').mockRejectedValue(new OfficeKitError('busy', 'Busy converter'))
  const denied = vi.spyOn(h.ctx.fs, 'readByteRange').mockRejectedValue(new FsError('Read access denied', 'FS_PERMISSION_DENIED'))
  const result = await h.call('document_convert', { input: h.input, format: 'pdf' })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'FS_PERMISSION_DENIED' } } })
  expect(convert).not.toHaveBeenCalled()
  denied.mockRestore()
})

it('preserves inherited tool denial after activation and unregisters all definitions when unloaded', async () => {
  const h = await setup()
  h.agent.ctx.tools.restrict({ deny: ['document_convert'] })
  await h.activate()
  expect(await h.call('document_convert', { input: h.input, format: 'pdf' })).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
  expect(h.ctx.tools.get('document_render', h.agent)).toBeDefined()
  await h.fiber.dispose()
  expect(h.ctx.tools.get('document_render', h.agent)).toBeUndefined()
  expect(h.ctx.tools.get('document_recalculate', h.agent)).toBeUndefined()
})

it.each([
  ['document_render', { pages: [0] }],
  ['document_render', { range: 'A1:B2' }],
  ['document_convert', { format: 'pptx' }],
  ['document_recalculate', { format: 'xlsx', output: 'overwrite.xlsx' }],
])('refuses invalid %s arguments before reading content', async (name, args) => {
  const h = await setup()
  await h.activate()
  const read = vi.spyOn(h.ctx.fs, 'readByteRange')
  expect(await h.call(name, { input: h.input, ...args })).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
  expect(read).not.toHaveBeenCalled()
})

it('refuses a non-image model before rendering', async () => {
  const h = await setup(false)
  await h.activate()
  const render = vi.spyOn(h.ctx.officeKit, 'renderImages')
  expect(await h.call('document_render', { input: h.input })).toMatchObject({ isError: true, error: { info: { code: 'MODEL_DOES_NOT_SUPPORT_IMAGES' } } })
  expect(render).not.toHaveBeenCalled()
})

it('failed skill loads and unaffiliated Agents cannot invoke document tools', async () => {
  const h = await setup()
  await h.call('skill', { name: 'missing' })
  expect(await h.call('document_convert', { input: h.input, format: 'pdf' })).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
})
