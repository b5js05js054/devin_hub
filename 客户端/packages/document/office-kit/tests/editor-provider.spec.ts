/** Source-plane Loader exercise of the public Office editor capability. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import type { EditorDocument, EditorInfo, OpenDocumentOptions } from '@deepseek-ai/libreoffice-kit/editor'
import { afterEach, expect, it, vi } from 'vitest'
import OfficeKit from '../src/index.ts'

const engine = vi.hoisted(() => ({ open: vi.fn<(request: OpenDocumentOptions) => Promise<EditorDocument>>() }))
vi.mock('@deepseek-ai/libreoffice-kit/editor', () => ({ openDocument: engine.open }))

const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  engine.open.mockReset()
})

async function provider(config: Partial<import('../src/index.ts').Config> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-editor-'))
  disposers.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  disposers.push(() => ctx.fiber.dispose())
  await ctx.plugin(OfficeKit, { outputDirectory: join(root, 'outputs'), ...config })
  return { ctx, service: ctx.officeKit }
}

const geometry: EditorInfo = { documentType: 'text', width: 100, height: 200, part: 0,
  rectangles: '0,0,100,200', parts: [{ index: 0, name: 'Page 1' }], renderBackend: 'ganesh' }
function document(): EditorDocument {
  return {
    processId: 123, initialInfo: geometry, missingFonts: [], writable: false, revision: 0,
    onEvent: () => () => {}, attachSurfaceTransport: async () => {}, detachSurfaceTransport: async () => {},
    waitForInput: async () => {},
    renderSurface: async (_area, width, height, frame) => ({ shared: true, requestId: frame.requestId, width, height, revision: 0 }),
    presentationSurface: async frame => ({ shared: true, requestId: frame.requestId, width: 1, height: 1, revision: 0 }),
    getInfo: async () => geometry, dispatch: async () => {}, input: async () => {}, setViewport: async () => {},
    setPart: async part => ({ ...geometry, part }),
    render: async () => ({ pixels: Uint8Array.of(1, 2, 3, 4), width: 1, height: 1, revision: 0 }),
    getSelection: async () => 'Selected text', getValues: async () => '{}', presentation: async () => {},
    presentationFrame: async () => ({ pixels: Uint8Array.of(1, 2, 3, 4), width: 1, height: 1, revision: 0 }),
    exportSnapshot: async () => { throw new Error('Document is read-only.') }, close: vi.fn(async () => {}),
  }
}

it('loads one provider exposing interactive documents alongside every existing conversion operation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-editor-loader-'))
  disposers.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  disposers.push(() => ctx.fiber.dispose())
  const config = join(root, 'cordis.yml')
  await writeFile(config, '- name: cordis:officeKit\n  config:\n    outputDirectory: ' + JSON.stringify(join(root, 'outputs')) + '\n')
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, officeKit: OfficeKit })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const service = ctx.get('officeKit')
  expect(service).toBeDefined()
  expect(typeof service?.convert).toBe('function')
  expect(typeof service?.renderImages).toBe('function')
  expect(typeof service?.convertTo).toBe('function')
  expect(typeof service?.recalculate).toBe('function')
  expect(typeof service?.openDocument, 'native preview requires the real shared provider editor entry').toBe('function')
})

it('opens caller-authorized bytes read-only with provider limits', async () => {
  const { service } = await provider({ timeoutMs: 5000, maxInputBytes: 1024, maxOutputBytes: 2048, maxArchiveEntries: 12 })
  engine.open.mockResolvedValue(document())
  const doc = await service.openDocument({ bytes: Uint8Array.of(80, 75, 3, 4), format: 'docx', renderBackend: 'ganesh', options: { maxOutputBytes: 4096 } })
  expect(doc.writable).toBe(false)
  expect(engine.open.mock.calls[0]?.[0]).toMatchObject({ writable: false, format: 'docx', renderBackend: 'ganesh',
    options: { timeoutMs: 5000, maxInputBytes: 1024, maxOutputBytes: 4096, maxArchiveEntries: 12 } })
  await doc.close()
})

it('rejects a writable request before the engine receives it', async () => {
  const { service } = await provider()
  await expect(service.openDocument({ bytes: Uint8Array.of(1), format: 'xlsx', writable: true })).rejects.toMatchObject({ code: 'invalid-request' })
  expect(engine.open).not.toHaveBeenCalled()
})

it('does not open an engine for a pre-cancelled caller or a disposed provider', async () => {
  const { ctx, service } = await provider()
  const reason = new Error('tab closed')
  await expect(service.openDocument({ bytes: Uint8Array.of(1), format: 'pptx', signal: AbortSignal.abort(reason) })).rejects.toBe(reason)
  await ctx.fiber.dispose()
  await expect(service.openDocument({ bytes: Uint8Array.of(1), format: 'pptx' })).rejects.toMatchObject({ code: 'unavailable' })
  expect(engine.open).not.toHaveBeenCalled()
})

it('closes a late document before rejecting cancellation, without publishing it to the caller', async () => {
  const { service } = await provider()
  const opened = Promise.withResolvers<EditorDocument>()
  const started = Promise.withResolvers<undefined>()
  engine.open.mockImplementation(async () => { started.resolve(undefined); return opened.promise })
  const abort = new AbortController(), reason = new Error('preview cancelled')
  const result = service.openDocument({ bytes: Uint8Array.of(1), format: 'docx', signal: abort.signal })
  const rejected = expect(result).rejects.toBe(reason)
  await started.promise
  abort.abort(reason)
  const late = document()
  opened.resolve(late)
  await rejected
  expect(late.close).toHaveBeenCalledOnce()
})

it('provider disposal waits for a late engine and active document cleanup', async () => {
  const { ctx, service } = await provider()
  const first = document(), late = document(), opened = Promise.withResolvers<EditorDocument>()
  const closeFirst = first.close
  const started = Promise.withResolvers<undefined>()
  engine.open.mockResolvedValueOnce(first).mockImplementationOnce(async () => { started.resolve(undefined); return opened.promise })
  await service.openDocument({ bytes: Uint8Array.of(1), format: 'docx' })
  const pending = service.openDocument({ bytes: Uint8Array.of(2), format: 'pptx' })
  const rejected = expect(pending).rejects.toMatchObject({ code: 'unavailable' })
  await started.promise
  let disposed = false
  const closing = ctx.fiber.dispose().then(() => { disposed = true })
  await Promise.resolve()
  expect(disposed).toBe(false)
  opened.resolve(late)
  await Promise.all([closing, rejected])
  expect(closeFirst).toHaveBeenCalledOnce()
  expect(late.close).toHaveBeenCalledOnce()
})

it('propagates engine failure without creating a converter or returning a document', async () => {
  const { service } = await provider()
  const failure = new Error('native engine refused input')
  engine.open.mockRejectedValueOnce(failure)
  await expect(service.openDocument({ bytes: Uint8Array.of(1), format: 'docx' })).rejects.toBe(failure)
})
