import type { BrowserWindow, IpcMainInvokeEvent, OpenDialogReturnValue } from 'electron'
import { execFile, type ChildProcess, type ExecFileException } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { developmentRuntimeDirectory } from '../scripts/desktop-build-paths.mjs'
import { DESKTOP_IPC, type DesktopPromptFileResult } from '../src/ipc.ts'

type Pick = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<DesktopPromptFileResult>
const native = vi.hoisted(() => ({
  app: { isPackaged: false, getAppPath: vi.fn<() => string>() },
  ipcMain: { handle: vi.fn<(name: string, handler: Pick) => void>() },
  dialog: { showOpenDialog: vi.fn<() => Promise<OpenDialogReturnValue>>() },
}))
vi.mock('electron', () => native)
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, execFile: vi.fn(actual.execFile) }
})
const { installDesktopPromptFilePicker } = await import('../src/prompt-file-preview.ts')
const desktop = fileURLToPath(new URL('..', import.meta.url))
const prepared = process.env.DSH_DESKTOP_PRIMARY_RUNTIME_DIR
  ?? (['win32', 'darwin'].includes(process.platform) ? developmentRuntimeDirectory() : undefined)
const withBundledPython = it.skipIf(!prepared || !existsSync(join(prepared, 'runtime.json')))

beforeEach(() => {
  vi.resetAllMocks()
  native.app.isPackaged = false
  native.app.getAppPath.mockReturnValue(desktop)
})

afterEach(() => { vi.unstubAllGlobals() })

async function scratch() {
  const root = await mkdtemp(join(tmpdir(), 'desktop preview 资料 '))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

function picker(primaryRuntime: string) {
  installDesktopPromptFilePicker(() => ({} as BrowserWindow), primaryRuntime)
  const handler = native.ipcMain.handle.mock.calls.find(([name]) => name === DESKTOP_IPC.promptFilesPick)![1]
  return (path: string) => {
    native.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [path] })
    return handler({} as IpcMainInvokeEvent)
  }
}

function processResult(error: ExecFileException | null, stdout: Buffer) {
  vi.mocked(execFile).mockImplementationOnce((...args: unknown[]) => {
    const callback = args[3] as (error: ExecFileException | null, stdout: Buffer, stderr: Buffer) => void
    callback(error, stdout, Buffer.from('Private diagnostic'))
    return {} as ChildProcess
  })
}

async function runtimeFixture(platform = process.platform) {
  const root = await scratch()
  await writeFile(join(root, 'runtime.json'), JSON.stringify({
    desktopVersion: '1.0.0', platform, arch: 'x64', python: '3.12.14', pythonPackages: {},
  }))
  return root
}

it.each(['win32', 'darwin'] as const)('starts only the %s manifest interpreter with bounded output, time and isolated argv', async (platform) => {
  const runtime = await runtimeFixture(platform)
  const file = join(runtime, '笔记 and notes.md')
  processResult(null, Buffer.from('  Original\r\n'))
  await expect(picker(runtime)(file)).resolves.toEqual({ kind: 'selected', name: '笔记 and notes.md', text: '  Original\r\n' })
  const executable = join(runtime, 'dependencies', 'python', ...(platform === 'win32' ? ['python.exe'] : ['bin', 'python3']))
  expect(execFile).toHaveBeenCalledExactlyOnceWith(executable, ['-I', '-B', join(desktop, 'resources/prompt-tools/read_prompt.py'), file],
    expect.objectContaining({ shell: false, windowsHide: true }), expect.any(Function))
  const options = vi.mocked(execFile).mock.calls[0]![2] as { timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv }
  expect(options.timeout).toBeGreaterThan(0)
  expect(options.timeout).toBeLessThanOrEqual(10_000)
  expect(options.maxBuffer).toBeGreaterThanOrEqual(1024 * 1024)
  expect(options.maxBuffer).toBeLessThanOrEqual(1024 * 1024 + 1)
  expect(Object.keys(options.env).filter(key => key.toLowerCase() !== 'systemroot')).toEqual([])
})

it.each([
  [2, 'invalid-file'], [3, 'too-large'], [1, 'unavailable'], ['ENOENT', 'unavailable'], ['ETIMEDOUT', 'unavailable'],
] as const)('returns only a category for a failed subprocess (%s)', async (code, want) => {
  const runtime = await runtimeFixture()
  processResult(Object.assign(new Error('Private diagnostic'), { code }), Buffer.from('Private document'))
  await expect(picker(runtime)(join(runtime, 'notes.zip'))).resolves.toEqual({ kind: 'error', code: want })
})

it('refuses non-absolute or unsupported native selections before starting Python', async () => {
  const root = await runtimeFixture()
  const pick = picker(root)
  for (const path of ['relative.md', join(root, 'notes.txt')]) {
    await expect(pick(path)).resolves.toEqual({ kind: 'error', code: 'invalid-file' })
  }
  expect(execFile).not.toHaveBeenCalled()
})

it('discards oversized stdout and incomplete or invalid UTF-8', async () => {
  const runtime = await runtimeFixture()
  const pick = picker(runtime)
  const path = join(runtime, 'notes.md')
  processResult(null, Buffer.alloc(1024 * 1024 + 1, 65))
  await expect(pick(path)).resolves.toEqual({ kind: 'error', code: 'too-large' })
  processResult(null, Buffer.from([0xe4, 0xb8]))
  await expect(pick(path)).resolves.toEqual({ kind: 'error', code: 'unavailable' })
})

it.each([['darwin', 'arm64'], ['win32', 'x64']] as const)('packages the helper and license as %s/%s runtime resources', (platform, arch) => {
  const config = createElectronBuilderConfig({
    DSH_DESKTOP_APP_ID: 'com.example.preview', DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.test',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.test'] }),
  }, platform, arch)
  expect(config.extraResources).toContainEqual({
    from: join(desktop, 'resources', 'prompt-tools'), to: 'runtime/prompt-tools', filter: ['read_prompt.py', 'LICENSE'],
  })
})

withBundledPython('previews a Markdown member from a selected ZIP', async () => {
  const name = '参考 notes.zip'
  const file = join(await scratch(), name)
  // Stored ZIP containing notes.md with one line of UTF-8 text.
  await writeFile(file, Buffer.from('UEsDBBQAAAAAAAAAIVCHaxh1DwAAAA8AAAAIAAAAbm90ZXMubWRTYW1wbGUgYXJjaGl2ZQpQSwECFAAUAAAAAAAAACFQh2sYdQ8AAAAPAAAACAAAAAAAAAAAAAAAgAEAAAAAbm90ZXMubWRQSwUGAAAAAAEAAQA2AAAANQAAAAAA', 'base64'))
  await expect(picker(prepared!)(file)).resolves.toEqual({ kind: 'selected', name, text: 'Sample archive\n' })
})

withBundledPython('uses the helper from packaged resources outside the application archive', async () => {
  const root = await scratch()
  const resources = join(root, 'resources')
  const tools = join(resources, 'runtime', 'prompt-tools')
  await mkdir(tools, { recursive: true })
  await copyFile(join(desktop, 'resources', 'prompt-tools', 'read_prompt.py'), join(tools, 'read_prompt.py'))
  native.app.isPackaged = true
  native.app.getAppPath.mockReturnValue(join(resources, 'app.asar'))
  vi.stubGlobal('process', { ...process, resourcesPath: resources })
  const selected = join(root, 'release.md')
  await writeFile(selected, 'Sample')
  await expect(picker(prepared!)(selected)).resolves.toEqual({ kind: 'selected', name: 'release.md', text: 'Sample' })
})

withBundledPython('returns unavailable if the application helper is absent', async () => {
  const root = await scratch()
  native.app.getAppPath.mockReturnValue(root)
  const selected = join(root, 'notes.md')
  await writeFile(selected, 'Sample')
  await expect(picker(prepared!)(selected)).resolves.toEqual({ kind: 'error', code: 'unavailable' })
})

withBundledPython.each([
  ['notes.md', Buffer.from([0xff]), 'invalid-file'],
  ['notes.zip', Buffer.from('Incomplete archive'), 'invalid-file'],
  ['notes.md', Buffer.alloc(1024 * 1024 + 1, 65), 'too-large'],
  ['notes.zip', Buffer.alloc(8 * 1024 * 1024 + 1), 'too-large'],
] as const)('returns a classified failure for %s (%#)', async (name, content, code) => {
  const selected = join(await scratch(), name)
  await writeFile(selected, content)
  await expect(picker(prepared!)(selected)).resolves.toEqual({ kind: 'error', code })
})

it('returns unavailable when the bundled runtime cannot be loaded', async () => {
  const root = await scratch()
  const selected = join(root, 'notes.md')
  await writeFile(selected, 'Notes')
  await expect(picker(root)(selected)).resolves.toEqual({ kind: 'error', code: 'unavailable' })
})

withBundledPython('previews the selected Markdown with spaces and Unicode through the prepared Python runtime', async () => {
  const root = await scratch()
  const name = '春日 notes & observations.MD'
  const selected = join(root, name)
  const text = '# Field notes\r\n\r\n天气晴。\r\n'
  await writeFile(selected, text)
  await expect(picker(prepared!)(selected)).resolves.toEqual({ kind: 'selected', name, text })
})
