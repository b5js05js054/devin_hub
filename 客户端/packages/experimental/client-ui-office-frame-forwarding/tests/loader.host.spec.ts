/** Real Office/Kit/frame Loader chain; only the external Office engine and Desktop native texture device are fakes. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Projections from '@deepseek-ai/dsh-session-projection'
import OfficeKit from '@deepseek-ai/dsh-office-kit'
import FrameForwarding from '@deepseek-ai/dsh-frame-forwarding'
import * as SharedTextures from '@deepseek-ai/dsh-shared-texture'
import type { RuntimeInfo } from '@deepseek-ai/libreoffice-kit'
import type { EditorDocument, EditorEvent, EditorInfo, OpenDocumentOptions } from '@deepseek-ai/libreoffice-kit/editor'
import { Peer } from '@deepseek-ai/dsh-host-authentication'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError, type Principal, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, expect, it, vi } from 'vitest'
import type { OfficeClientId, OfficeDocumentId, OfficeOpenedDocument, OfficeOpenRequest, OfficeSelectionCommand } from '../src/types.ts'

const engine = vi.hoisted(() => ({
  open: vi.fn<(request: OpenDocumentOptions) => Promise<EditorDocument>>(),
  runtime: vi.fn<() => Promise<RuntimeInfo>>(),
}))
vi.mock('@deepseek-ai/libreoffice-kit', async original => ({
  ...await original<typeof import('@deepseek-ai/libreoffice-kit')>(), discoverRuntime: engine.runtime,
}))
vi.mock('@deepseek-ai/libreoffice-kit/editor', () => ({ openDocument: engine.open }))

const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  engine.open.mockReset()
  engine.runtime.mockReset()
})

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** Non-owner identity for Office executor admission. */
    'office-preview-test-guest': { readonly kind: 'office-preview-test-guest' }
  }
}

/** Simulate only the native receiver binary and Desktop texture device; the frame service and its loader stay real. */
async function externalDesktop(root: string) {
  const receiverPath = join(root, 'receiver.cjs')
  const journal = join(root, 'receiver.log')
  await writeFile(receiverPath, [
    "const { appendFileSync } = require('node:fs')",
    'const record = event => appendFileSync(' + JSON.stringify(journal) + ", event + '\\n')",
    'module.exports = {',
    '  createBudget() { return {} },',
    "  create() { record('created'); return { native: {}, tx: 'office-test-host-only-tx' } },",
    '  send() {}, release() { return true }, setDeliverable() {},',
    "  attachSink() { record('attached') },",
    "  async close() { record('closed') },",
    '}', '',
  ].join('\n'))
  await writeFile(join(root, 'receiver.json'), JSON.stringify({
    platform: `${process.platform}-${process.arch}`, protocolVersion: 2,
    capabilities: ['transferable-tx', 'producer-local-handles'],
  }))
  const hopPath = join(root, 'hop.cjs')
  await writeFile(hopPath, [
    'module.exports = {',
    '  connect() { return { native: {}, sink: {} } }, close() {},',
    '}', '',
  ].join('\n'))
  const transport: Context['desktopTextureTransport'] = {
    async request(request) {
      return request.op === 'adapter-luid' ? '0:1234'
        : { supported: true, pid: 77, hop: { addon: hopPath }, ingress: { endpoint: 'office-test-native-ingress' } }
    },
    onDisconnect() { return () => {} },
  }
  return {
    name: 'office-preview-test-desktop',
    apply(ctx: Context) {
      ctx.provide('desktopFrameReceiver', { path: receiverPath })
      ctx.provide('desktopTextureTransport', transport)
    },
  }
}

async function openHost(native = false) {
  const entry = await import('../src/index.ts')
  expect(entry, 'Office preview needs its real Host consumer entry').toBeDefined()
  if (entry === undefined) throw new Error('Office preview Host entry is unavailable')
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-preview-loader-'))
  disposers.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  disposers.push(() => ctx.fiber.dispose())
  const desktop = native ? await externalDesktop(root) : undefined
  const config = join(root, 'cordis.yml')
  await writeFile(config, [
    '- name: cordis:projections',
    '- name: cordis:policy', '  config:', '    workspaceRoot: ' + JSON.stringify(root),
    '- name: cordis:fs', '  config:', '    cwd: ' + JSON.stringify(root),
    '- name: cordis:kit', '  config:', '    outputDirectory: ' + JSON.stringify(join(root, 'outputs')),
    ...native ? ['- name: cordis:desktop', '- name: cordis:textures', '- name: cordis:frames'] : [],
    '- name: cordis:office', '',
  ].join('\n'))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, {
    include: Include, projections: Projections, policy: SandboxPolicy, fs: FsLocal, kit: OfficeKit, office: entry.default,
    desktop, textures: SharedTextures, frames: FrameForwarding,
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const preview = ctx.get('officePreview')
  if (preview === undefined) throw new Error('Office preview service did not activate')
  return { ctx, preview, root }
}

function caller(ctx: Context, principal: Principal, method: string) {
  const peer = new Peer(ctx, { principal })
  const invocation: RemoteInvocation = {
    peer, service: 'officePreview', request: { namespace: 'officePreview', method, args: {} },
    signal: peer.signal, async *uplink() {},
  }
  const preview = ctx.extend({ invocation }).get('officePreview')
  if (preview === undefined) throw new Error('Office preview service did not activate')
  return preview
}

it('boots the real Office preview service without opening a native engine in an ordinary Host', async () => {
  const { ctx, preview } = await openHost()
  expect(await preview.availability()).toEqual({ local: false })
  expect(typeof ctx.officeKit.convert).toBe('function')
  expect(typeof ctx.officeKit.renderImages).toBe('function')
})

it('refuses non-owner calls in the Office executors before native, file, document, or stream work', async () => {
  const { ctx, preview, root } = await openHost()
  const guest = (method: string) => caller(ctx, { kind: 'office-preview-test-guest' }, method)
  const documentId = brandString<OfficeDocumentId>('unopened-office-document')
  const lifetime = new AbortController()
  lifetime.abort()
  const operations: readonly (readonly [string, () => unknown])[] = [
    ['availability', () => guest('availability').availability()],
    ['open', () => guest('open').open({
      sessionId: brandString<SessionId>('office-owner-admission'), workspaceRoot: root,
    }, { address: 'file:test.docx', owner: brandString<OfficeOpenRequest['owner']>('office-tab'), revision: 1, path: 'test.docx' },
    lifetime.signal)[Symbol.asyncIterator]().next()],
    ['events', () => guest('events').events(lifetime.signal)[Symbol.asyncIterator]().next()],
    ['retain', () => guest('retain').retain(documentId, brandString<OfficeClientId>('office-client'),
      lifetime.signal)[Symbol.asyncIterator]().next()],
    ['info', () => guest('info').info(documentId)],
    ['release', () => guest('release').release(documentId)],
  ]
  const results = await Promise.allSettled(operations.map(([, run]) => Promise.resolve().then(run)))
  for (const [index, result] of results.entries()) {
    const method = operations[index]![0]
    expect.soft(result.status, method).toBe('rejected')
    if (result.status !== 'rejected') continue
    expect.soft(result.reason, method).toBeInstanceOf(RemoteError)
    expect.soft(result.reason, method).toMatchObject({ code: 'gateway/bad-request', message: 'owner-required' })
  }
  expect(await caller(ctx, { kind: 'owner' }, 'availability').availability()).toEqual({ local: false })
  expect(await preview.availability()).toEqual({ local: false })
  await expect(caller(ctx, { kind: 'owner' }, 'release').release(documentId)).resolves.toBeUndefined()
  await expect(preview.release(documentId)).resolves.toBeUndefined()
})

it.skipIf(process.platform !== 'win32' && process.platform !== 'darwin')(
  'opens a local file through the real Loader chain, rejects content input in the executor, and releases its native channel',
  async () => {
    const info: EditorInfo = { documentType: 'text', width: 100, height: 200, part: 0,
      rectangles: '0,0,100,200', parts: [{ index: 0, name: 'Page 1' }], renderBackend: 'ganesh' }
    let closed = false, selected = false, contentCommands = 0
    const attachments: string[] = []
    const listeners = new Set<(event: EditorEvent) => void>()
    const native: EditorDocument = {
      processId: 123, initialInfo: info, missingFonts: [], writable: false, revision: 0,
      onEvent: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      attachSurfaceTransport: async (tx) => { attachments.push(tx) }, detachSurfaceTransport: async () => {},
      waitForInput: async () => {}, getInfo: async () => info,
      dispatch: async (command) => { if (command === 'SelectAll') selected = true; else contentCommands++ },
      input: async (input) => { if (input.op === 'key' && input.character !== 0) contentCommands++ },
      setViewport: async () => {}, setPart: async part => ({ ...info, part }),
      render: async () => ({ pixels: Uint8Array.of(1, 2, 3, 4), width: 1, height: 1, revision: 0 }),
      renderSurface: async (_area, width, height, frame) => ({ shared: true, requestId: frame.requestId, width, height, revision: 0 }),
      presentationSurface: async frame => ({ shared: true, requestId: frame.requestId, width: 1, height: 1, revision: 0 }),
      getSelection: async () => selected ? 'Selected text' : '', getValues: async () => '{}', presentation: async () => {},
      presentationFrame: async () => ({ pixels: Uint8Array.of(1, 2, 3, 4), width: 1, height: 1, revision: 0 }),
      exportSnapshot: async () => { throw new Error('Read-only preview has no snapshots') },
      close: async () => { closed = true },
    }
    engine.runtime.mockResolvedValue({ version: 'test-engine', backend: 'native', nativePreview: true,
      cliPath: 'external-test-engine', nodeApiPath: 'external-test-api' })
    engine.open.mockImplementation(async (request) => {
      request.onProgress?.('engine')
      request.onProgress?.('document')
      return native
    })
    const { ctx, root } = await openHost(true)
    const preview = caller(ctx, { kind: 'owner' }, 'open')
    const source = Uint8Array.of(80, 75, 3, 4, 1, 2)
    await writeFile(join(root, 'test.docx'), source)
    expect(await preview.availability()).toEqual({ local: true })
    const stages: string[] = []
    let opened: OfficeOpenedDocument | undefined
    const scope = { sessionId: brandString<SessionId>('office-native-loader'), workspaceRoot: root }
    const request = { address: 'file:test.docx', owner: brandString<OfficeOpenRequest['owner']>('office-native-tab'),
      revision: 1, path: 'test.docx' }
    for await (const progress of preview.open(scope, request, new AbortController().signal)) {
      if (progress.kind === 'stage') stages.push(progress.stage)
      else opened = progress.document
    }
    expect(stages).toEqual(['engine', 'document'])
    expect(opened?.nativeView).toBeDefined()
    if (opened?.nativeView === undefined) throw new Error('Native document has no frame channel')
    const { documentId, nativeView: { rx } } = opened
    expect(ctx.frameForwarding.isOpen(rx)).toBe(true)
    const engineRequest = engine.open.mock.calls[0]?.[0]
    if (engineRequest === undefined) throw new Error('Office engine did not receive the local file')
    expect(Array.from(engineRequest.bytes)).toEqual(Array.from(source))
    expect(engineRequest).toMatchObject({ writable: false, format: 'docx', renderBackend: 'ganesh' })
    expect(attachments).toEqual(['office-test-host-only-tx'])
    expect(JSON.stringify(opened)).not.toContain('office-test-host-only-tx')
    await preview.command(documentId, { command: 'SelectAll', arguments: {} })
    expect(await preview.selection(documentId, 'text/plain;charset=utf-8')).toMatchObject({ documentId, text: 'Selected text' })
    await expect(preview.input(documentId, { op: 'key', type: 0, character: 65, key: 0 })).rejects.toThrow('read-only')
    const attemptedEdit = JSON.parse('{"command":"Delete","arguments":{}}') as OfficeSelectionCommand
    await expect(preview.command(documentId, attemptedEdit)).rejects.toThrow('read-only')
    expect(contentCommands).toBe(0)
    expect(await readFile(join(root, 'test.docx'))).toEqual(Buffer.from(source))
    await preview.release(documentId)
    await preview.release(documentId)
    expect(closed).toBe(true)
    expect(listeners.size).toBe(0)
    expect(ctx.frameForwarding.isOpen(rx)).toBe(false)
    expect((await readFile(join(root, 'receiver.log'), 'utf8')).trim().split('\n')).toEqual(['created', 'attached', 'closed'])
    await expect(preview.info(documentId)).rejects.toMatchObject({ code: 'office/document-expired' })
  },
)
