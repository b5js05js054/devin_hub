// @vitest-environment jsdom
import { JSDOM } from 'jsdom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installMandatoryUpdateOverlay } from '../src/preload-mandatory-overlay.ts'
import { syncWindowsAppearance } from '../src/preload-windows.ts'
import { DESKTOP_IPC, type DshDesktopProductApi } from '../src/ipc.ts'

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), off: vi.fn(), send: vi.fn() },
  webUtils: { getPathForFile: vi.fn() },
  sharedTexture: { subtle: { finishTransferSharedTexture: vi.fn() } },
}))
vi.mock('electron', () => electron)
vi.mock('../src/preload-platform.ts', () => ({ markDocumentPlatform: vi.fn(), syncWindowFullscreen: vi.fn() }))
vi.mock('../src/preload-theme.ts', () => ({ syncNativeTheme: vi.fn() }))
vi.mock('../src/preload-windows.ts', () => ({ syncWindowsAppearance: vi.fn() }))
vi.mock('../src/preload-mandatory-overlay.ts', () => ({ installMandatoryUpdateOverlay: vi.fn() }))

beforeEach(() => { vi.stubGlobal('process', { ...process, isMainFrame: true }) })
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.resetModules() })

it('offers only channel status and primitive selection without renderer-supplied unlock authority', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as
    { updates: { channels?: { status(): Promise<unknown>; select(channel: string): Promise<unknown> } } }
  expect(api.updates.channels).toBeDefined()
  const channels = api.updates.channels!
  await channels.status()
  await Reflect.apply(channels.select, channels, ['nightly', true, 'https://renderer.invalid/package.exe'])
  expect(electron.ipcRenderer.invoke.mock.calls).toEqual([
    ['dsh-desktop:updates-channel-status'], ['dsh-desktop:updates-channel-select', 'nightly'],
  ])
  expect(channels).not.toHaveProperty('unlock')
  expect(channels).not.toHaveProperty('install')
})

const textureTransfer = {
  transfer: 'electron-transfer', syncToken: 'sync', pixelFormat: 'rgba', timestamp: 0,
  codedSize: { width: 4, height: 4 }, visibleRect: { x: 0, y: 0, width: 4, height: 4 },
}

function textureHandler(): (event: unknown, value: unknown) => void {
  return electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'dsh-desktop:shared-texture')![1] as
    (event: unknown, value: unknown) => void
}

it('refuses a texture before importing it when the product document has no consumer', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const handler = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'dsh-desktop:shared-texture')?.[1]
  expect(handler).toBeTypeOf('function')
  textureHandler()({}, { id: 7, transfer: textureTransfer, metadata: '{}' })
  expect(electron.sharedTexture.subtle.finishTransferSharedTexture).not.toHaveBeenCalled()
  expect(electron.ipcRenderer.send).toHaveBeenCalledWith('dsh-desktop:shared-texture-imported', 7, { error: 'Shared textures have no consumer' })
  expect(electron.ipcRenderer.send.mock.calls.some(([channel]) => channel === 'dsh-desktop:shared-texture-released')).toBe(false)
})

it('keeps a delivered texture leased after unsubscribe and reports release only after GPU completion', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as {
    textures?: { onFrame(listener: (lease: { frame: { close(): void }; metadata: unknown; release(): void }) => void): () => void }
  }
  expect(api.textures).toBeDefined()
  let gpuComplete!: () => void
  const frame = { close: vi.fn() }
  const imported = {
    getVideoFrame: () => frame, getFrameCreationSyncToken: () => ({ syncToken: 'created' }),
    release: vi.fn((callback?: () => void) => { if (callback !== undefined) gpuComplete = callback }),
  }
  electron.sharedTexture.subtle.finishTransferSharedTexture.mockReturnValue(imported)
  const received: Array<{ frame: { close(): void }; metadata: unknown; release(): void }> = []
  const dispose = api.textures!.onFrame(lease => { received.push(lease) })
  textureHandler()({}, { id: 8, transfer: textureTransfer, metadata: '{"view":"preview"}' })
  expect(received).toHaveLength(1)
  expect(received[0]!.metadata).toEqual({ view: 'preview' })
  dispose()
  expect(frame.close).not.toHaveBeenCalled()
  expect(imported.release).not.toHaveBeenCalled()
  received[0]!.release()
  received[0]!.release()
  expect(frame.close).toHaveBeenCalledOnce()
  expect(imported.release).toHaveBeenCalledOnce()
  expect(electron.ipcRenderer.send.mock.calls.some(([channel]) => channel === 'dsh-desktop:shared-texture-released')).toBe(false)
  gpuComplete()
  expect(electron.ipcRenderer.send).toHaveBeenCalledWith('dsh-desktop:shared-texture-released', 8)
})

it('invalidates a texture after lost import synchronization without returning producer write credit', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as {
    textures?: { onFrame(listener: (lease: object) => void): () => void }
  }
  expect(api.textures).toBeDefined()
  const listener = vi.fn()
  api.textures!.onFrame(listener)
  const imported = { getFrameCreationSyncToken: () => { throw new Error('GPU synchronization lost') }, release: vi.fn() }
  electron.sharedTexture.subtle.finishTransferSharedTexture.mockReturnValue(imported)
  textureHandler()({}, { id: 9, transfer: textureTransfer, metadata: '{}' })
  expect(listener).not.toHaveBeenCalled()
  expect(imported.release).toHaveBeenCalledOnce()
  expect(electron.ipcRenderer.send).toHaveBeenCalledWith('dsh-desktop:shared-texture-imported', 9, {
    error: 'GPU synchronization lost', invalidated: true,
  })
  expect(electron.ipcRenderer.send.mock.calls.some(([channel]) => channel === 'dsh-desktop:shared-texture-released')).toBe(false)
})

it('reads only native login API-key presence through the onboarding bridge', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  electron.ipcRenderer.invoke.mockResolvedValueOnce(true)
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshOnboarding')?.[1] as { hasApiKey(): Promise<boolean> }
  expect(await api.hasApiKey()).toBe(true)
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(DESKTOP_IPC.onboardingApiKey)
})

it('exposes onboarding size activation to the application document', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshOnboarding')?.[1] as { setActive(active: boolean): void }
  api.setActive(true)
  api.setActive(false)
  expect(electron.ipcRenderer.send.mock.calls).toEqual([[DESKTOP_IPC.onboardingActive, true], [DESKTOP_IPC.onboardingActive, false]])
})

it('limits product documents to update status and a native confirmation action', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/index.html'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as DshDesktopProductApi
  await api.updates.status()
  await api.updates.open()
  expect(electron.ipcRenderer.invoke.mock.calls).toEqual([[DESKTOP_IPC.updatesStatus], [DESKTOP_IPC.updatesOpen]])
  expect(api).not.toHaveProperty('plugins')
  expect(api).not.toHaveProperty('backend')
  expect(api.updates).not.toHaveProperty('install')
  const listener = vi.fn()
  const dispose = api.updates.subscribe(listener)
  const handler = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === DESKTOP_IPC.updatesPresentation)?.[1] as
    (event: unknown, state: unknown) => void
  handler({}, { visible: false })
  expect(listener).toHaveBeenCalledWith({ visible: false })
  dispose()
  expect(electron.ipcRenderer.off).toHaveBeenCalledWith(DESKTOP_IPC.updatesPresentation, handler)
})

it.each(['dsh-app://shell/plugin-manager.html', 'dsh-app://other/index.html', 'https://shell/startup.html', 'http://example.com/'])('exposes only the carrier marker to %s', async (url) => {
  vi.stubGlobal('location', new URL(url))
  await import('../src/preload-app.ts')
  expect(electron.contextBridge.exposeInMainWorld).toHaveBeenCalledWith('dshDesktop', { protocolVersion: 1 })
  expect(electron.ipcRenderer.on.mock.calls.some(([channel]) => channel === DESKTOP_IPC.browserOpenRequested)).toBe(false)
})

it('exports original bytes only through constrained file-action and drag IPC', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as DshDesktopProductApi
  expect(api.fileActions).toBeDefined()
  expect(api.fileDrag).toBeDefined()
  const request = { bytes: new Uint8Array([0, 255, 2]), name: 'original.png', mediaType: 'image/png', mode: 'saveAs' as const }
  electron.ipcRenderer.invoke.mockResolvedValueOnce({ status: 'cancelled' })
  await expect(api.fileActions.save(request)).resolves.toEqual({ status: 'cancelled' })
  expect(electron.ipcRenderer.invoke).toHaveBeenLastCalledWith('dsh-desktop:file-save', request)
  await api.fileActions.reveal('C:/saved/original.png')
  expect(electron.ipcRenderer.invoke).toHaveBeenLastCalledWith('dsh-desktop:file-reveal', 'C:/saved/original.png')
  const source = { kind: 'bytes' as const, bytes: request.bytes, name: request.name, mediaType: request.mediaType }
  electron.ipcRenderer.invoke.mockResolvedValueOnce('opaque-drag')
  const handle = await api.fileDrag.prepare(source, 'request' as Parameters<typeof api.fileDrag.prepare>[1])
  expect(electron.ipcRenderer.invoke).toHaveBeenLastCalledWith('dsh-desktop:file-drag-prepare', source, 'request')
  await api.fileDrag.start(handle)
  expect(electron.ipcRenderer.invoke).toHaveBeenLastCalledWith('dsh-desktop:file-drag-start', 'opaque-drag')
  electron.ipcRenderer.invoke.mockResolvedValue(undefined)
  api.fileDrag.release(handle)
  expect(electron.ipcRenderer.invoke).toHaveBeenLastCalledWith('dsh-desktop:file-drag-release', 'opaque-drag')
  api.fileDrag.cancel('request' as Parameters<typeof api.fileDrag.cancel>[0])
  expect(electron.ipcRenderer.invoke).toHaveBeenLastCalledWith('dsh-desktop:file-drag-cancel', 'request')
})

it('picks a prompt file through a path-free application IPC call', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as DshDesktopProductApi
  expect(api.promptFiles).toBeDefined()
  const preview = { kind: 'selected', name: 'notes.md', text: 'Sample text' }
  electron.ipcRenderer.invoke.mockResolvedValueOnce(preview)
  // JavaScript callers can supply extra arguments even to a zero-argument TypeScript operation.
  await expect(Reflect.apply(api.promptFiles.pick, api.promptFiles, ['/renderer/input.md'])).resolves.toEqual(preview)
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith('dsh-desktop:prompt-files-pick')
  electron.ipcRenderer.invoke.mockRejectedValueOnce(new Error('IPC closed'))
  await expect(api.promptFiles.pick()).resolves.toEqual({ kind: 'error', code: 'unavailable' })
})

it('reads the local machine description only from the application main frame', async () => {
  const description = 'platform=darwin; os=15.6; app_arch=arm64; cpu=Apple M4; memory_gib=32.0'
  vi.stubGlobal('location', new URL('dsh-app://app/index.html'))
  electron.ipcRenderer.invoke.mockResolvedValue(description)
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as DshDesktopProductApi
  await expect(api.deviceInfo()).resolves.toBe(description)
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(DESKTOP_IPC.deviceInfo)
  vi.resetModules()
  electron.contextBridge.exposeInMainWorld.mockClear()
  vi.stubGlobal('process', { ...process, isMainFrame: false })
  await import('../src/preload-app.ts')
  expect(electron.contextBridge.exposeInMainWorld).toHaveBeenCalledWith('dshDesktop', { protocolVersion: 1 })
})

it('exposes asynchronous boot only to the local application document', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktopBoot')?.[1] as { ready(): Promise<unknown>; failed(message: string): Promise<void> }
  await api.ready()
  await api.failed('client mount failed')
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(DESKTOP_IPC.bootFailed, 'client mount failed')
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(DESKTOP_IPC.boot)
  vi.resetModules()
  electron.contextBridge.exposeInMainWorld.mockClear()
  vi.stubGlobal('location', new URL('https://other.example/'))
  await import('../src/preload-app.ts')
  expect(electron.contextBridge.exposeInMainWorld.mock.calls.some(([name]) => name === 'dshDesktopBoot')).toBe(false)
})

it('exposes a directory picker only to the local application document', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === '__DSH_DIRECTORY_PICKER__')?.[1] as { pick(): Promise<string | null> }
  electron.ipcRenderer.invoke.mockResolvedValue('/workspace')
  await expect(api.pick()).resolves.toBe('/workspace')
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(DESKTOP_IPC.directoryPick)
  for (const url of ['dsh-app://shell/startup.html', 'https://example.com/']) {
    vi.resetModules()
    electron.contextBridge.exposeInMainWorld.mockClear()
    vi.stubGlobal('location', new URL(url))
    await import('../src/preload-app.ts')
    expect(electron.contextBridge.exposeInMainWorld.mock.calls.some(([name]) => name === '__DSH_DIRECTORY_PICKER__')).toBe(false)
  }
})

it('reports host paths of picked files only to the local application document', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === '__DSH_HOST_PATHS__')?.[1] as { pathFor(file: File): string }
  const picked = new File(['x'], 'notes.md')
  electron.webUtils.getPathForFile.mockReturnValue('/Users/me/notes.md')
  expect(api.pathFor(picked)).toBe('/Users/me/notes.md')
  expect(electron.webUtils.getPathForFile).toHaveBeenCalledExactlyOnceWith(picked)
  for (const url of ['dsh-app://shell/startup.html', 'https://example.com/']) {
    vi.resetModules()
    electron.contextBridge.exposeInMainWorld.mockClear()
    vi.stubGlobal('location', new URL(url))
    await import('../src/preload-app.ts')
    expect(electron.contextBridge.exposeInMainWorld.mock.calls.some(([name]) => name === '__DSH_HOST_PATHS__')).toBe(false)
  }
})

it.each(['dsh-app://app/', 'dsh-app://shell/plugin-manager.html', 'https://example.com/'])(
  'installs Windows appearance only for the application document (%s)', async (url) => {
    vi.stubGlobal('location', new URL(url))
    await import('../src/preload-app.ts')
    expect(syncWindowsAppearance).toHaveBeenCalledTimes(url === 'dsh-app://app/' ? 1 : 0)
  },
)

it('moves welcome-entry focus to the document without changing keyboard tab order', async () => {
  const dom = new JSDOM('<body><button>Sidebar</button><input></body>')
  try {
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('location', new URL('dsh-app://app/'))
    await import('../src/preload-app.ts')
    const enter = electron.ipcRenderer.on.mock.calls.find(([channel]) => channel === DESKTOP_IPC.enterWorkspace)![1] as () => void
    const button = dom.window.document.querySelector('button')!
    button.focus()
    enter()
    expect(dom.window.document.activeElement).toBe(dom.window.document.body)
    expect(dom.window.document.body.hasAttribute('tabindex')).toBe(false)
    expect(button.tabIndex).toBe(0)
    dom.window.document.body.setAttribute('tabindex', '-1')
    button.focus()
    enter()
    expect(dom.window.document.body.getAttribute('tabindex')).toBe('-1')
  } finally { dom.window.close() }
})

it.each(['win32', 'darwin'] as const)('installs the embedded mandatory UI only in the Windows app document (%s)', async (platform) => {
  vi.stubGlobal('process', { ...process, platform })
  for (const url of ['dsh-app://app/', 'dsh-app://shell/mandatory-update.html', 'https://example.com/']) {
    vi.resetModules()
    vi.mocked(installMandatoryUpdateOverlay).mockClear()
    vi.stubGlobal('location', new URL(url))
    await import('../src/preload-app.ts')
    expect(installMandatoryUpdateOverlay).toHaveBeenCalledTimes(platform === 'win32' && url === 'dsh-app://app/' ? 1 : 0)
  }
})

it('exposes constrained shortcut operations and releases configuration subscriptions', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as DshDesktopProductApi
  await api.shortcuts.get([])
  expect(api.shortcuts).not.toHaveProperty('reload')
  await api.shortcuts.recording(true)
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(DESKTOP_IPC.shortcutsGet, [])
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(DESKTOP_IPC.shortcutsRecording, true)
  const listener = vi.fn()
  const off = api.shortcuts.subscribe(listener)
  const handler = electron.ipcRenderer.on.mock.calls.find(([name]) => name === DESKTOP_IPC.shortcutsChanged)![1] as
    (event: unknown, state: unknown) => void
  handler({}, { status: 'ready' })
  expect(listener).toHaveBeenCalledWith({ status: 'ready' })
  off(); expect(electron.ipcRenderer.off).toHaveBeenCalledWith(DESKTOP_IPC.shortcutsChanged, handler)
})

it('withholds the product API from same-origin child frames', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  vi.stubGlobal('process', { ...process, isMainFrame: false })
  await import('../src/preload-app.ts')
  expect(electron.contextBridge.exposeInMainWorld).toHaveBeenCalledWith('dshDesktop', { protocolVersion: 1 })
})

it('forwards only the focused product iframe and releases native input subscriptions', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as DshDesktopProductApi
  const listener = vi.fn()
  const off = api.keyboard.subscribe(listener)
  const handler = electron.ipcRenderer.on.mock.calls.find(([name]) => name === DESKTOP_IPC.shortcutsInput)![1] as
    (event: unknown, state: unknown) => void
  const input = { kind: 'iframe', frameName: 'preview', revision: 'current' }
  handler({}, input)
  const frame = document.createElement('iframe')
  document.body.append(frame)
  frame.name = 'preview'
  frame.focus()
  handler({}, input)
  expect(listener).not.toHaveBeenCalled()
  frame.setAttribute('data-html-preview', '')
  handler({}, { ...input, frameName: 'stale' })
  handler({}, { ...input, frameName: '' })
  expect(listener).not.toHaveBeenCalled()
  handler({}, input)
  expect(listener).toHaveBeenCalledExactlyOnceWith(input)
  frame.remove()
  handler({}, input)
  expect(listener).toHaveBeenCalledTimes(1)
  const menu = { kind: 'menu', commandId: 'page.close', revision: 'current' }
  handler({}, menu)
  expect(listener).toHaveBeenLastCalledWith(menu)
  off()
  expect(electron.ipcRenderer.off).toHaveBeenCalledWith(DESKTOP_IPC.shortcutsInput, handler)
})

it('forwards browser guest input only for the focused live webview lease', async () => {
  vi.stubGlobal('location', new URL('dsh-app://app/'))
  await import('../src/preload-app.ts')
  const api = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'dshDesktop')?.[1] as DshDesktopProductApi
  const listener = vi.fn()
  const off = api.keyboard.subscribe(listener)
  const handler = electron.ipcRenderer.on.mock.calls.find(([name]) => name === DESKTOP_IPC.shortcutsInput)![1] as
    (event: unknown, state: unknown) => void
  const input = { kind: 'webview', frameName: 'guest', revision: 'current' }
  const frame = document.createElement('webview')
  frame.tabIndex = 0
  frame.setAttribute('name', 'guest')
  document.body.append(frame)
  frame.focus()
  handler({}, input)
  expect(listener).not.toHaveBeenCalled()
  frame.setAttribute('data-sidebar-browser-frame', 'webview')
  handler({}, { ...input, frameName: '' })
  handler({}, { ...input, frameName: 'old' })
  expect(listener).not.toHaveBeenCalled()
  handler({}, input)
  expect(listener).toHaveBeenCalledExactlyOnceWith(input)
  const other = document.createElement('input')
  document.body.append(other)
  other.focus()
  handler({}, input)
  frame.remove()
  handler({}, input)
  expect(listener).toHaveBeenCalledOnce()
  off()
})
