import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MessageBoxOptions } from 'electron'
import { expect, it, onTestFinished, vi } from 'vitest'
import { DesktopDiagnosticExport } from '../src/diagnostic-export.ts'
import { en, zh } from '../src/locale.ts'

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'bailan-diag-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const destination = join(directory, 'report.json')
  const logs = join(directory, 'crash-logs')
  const available = vi.fn(() => true)
  const chooseFile = vi.fn<() => Promise<string | undefined>>(async () => destination)
  const show = vi.fn(async (_options: MessageBoxOptions) => ({ response: 1, checkboxChecked: false }))
  const facts = vi.fn(() => ({ appVersion: '1.0.0', locale: 'zh-CN', backendPhase: 'starting', updatePhase: 'idle',
    logsDirectory: logs } as const))
  const exporter = new DesktopDiagnosticExport({ available, chooseFile, show, facts, messages: () => zh })
  const read = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(destination, 'utf8')) as Record<string, unknown>
  return { directory, destination, logs, available, chooseFile, show, facts, exporter, read }
}

it('leaves both an untouched menu and declined consent free of export reads, files and uploads', async () => {
  const t = await setup()
  const network = vi.spyOn(globalThis, 'fetch')
  onTestFinished(() => { network.mockRestore() })
  expect(t.show).not.toHaveBeenCalled()
  t.show.mockResolvedValue({ response: 0, checkboxChecked: false })
  await t.exporter.show()
  expect(t.show).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    type: 'question', detail: zh.diagnosticExportScope, buttons: [zh.cancel, zh.diagnosticExportChoose], cancelId: 0,
  }))
  expect(t.chooseFile).not.toHaveBeenCalled()
  expect(t.facts).not.toHaveBeenCalled()
  expect(await readdir(t.directory)).toEqual([])
  expect(network).not.toHaveBeenCalled()
})

it('samples nothing after the user cancels the save picker', async () => {
  const t = await setup()
  t.chooseFile.mockResolvedValue(undefined)
  await t.exporter.show()
  expect(t.chooseFile).toHaveBeenCalledOnce()
  expect(t.facts).not.toHaveBeenCalled()
  expect(t.show).toHaveBeenCalledOnce()
  expect(await readdir(t.directory)).toEqual([])
})

it('drops a save choice whose owning window went away', async () => {
  const t = await setup()
  t.chooseFile.mockImplementation(async () => { t.available.mockReturnValue(false); return t.destination })
  await t.exporter.show()
  expect(t.facts).not.toHaveBeenCalled()
  expect(t.show).toHaveBeenCalledOnce()
  expect(await readdir(t.directory)).toEqual([])
})

it('joins repeated clicks while choosing, then requires fresh consent for another export', async () => {
  const t = await setup()
  const choice = Promise.withResolvers<string>()
  t.chooseFile.mockReturnValue(choice.promise)
  const first = t.exporter.show()
  const second = t.exporter.show()
  await vi.waitFor(() => { expect(t.chooseFile).toHaveBeenCalledOnce() })
  expect(t.facts).not.toHaveBeenCalled()
  choice.resolve(t.destination)
  await Promise.all([first, second])
  expect(t.facts).toHaveBeenCalledOnce()
  expect((await t.read()).backendPhase).toBe('starting')
  t.show.mockResolvedValue({ response: 0, checkboxChecked: false })
  await t.exporter.show()
  expect(t.show.mock.calls.filter(([options]) => options.type === 'question')).toHaveLength(2)
  expect(t.chooseFile).toHaveBeenCalledOnce()
})

it('keeps an occupied destination intact and reports a local save failure without its private path', async () => {
  const t = await setup()
  const occupied = join(t.directory, 'private-user-name')
  await writeFile(occupied, 'existing data')
  t.chooseFile.mockResolvedValue(join(occupied, 'report.json'))
  await t.exporter.show()
  expect(await readFile(occupied, 'utf8')).toBe('existing data')
  expect(await readdir(t.directory)).toEqual(['private-user-name'])
  expect(t.show).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', message: zh.diagnosticExportFailed }))
  expect(JSON.stringify(t.show.mock.calls)).not.toContain('private-user-name')
  t.chooseFile.mockResolvedValue(t.destination)
  await t.exporter.show()
  expect(t.show).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'info', message: zh.diagnosticExportSaved }))
  expect((await t.read()).locale).toBe('zh-CN')
})

it('reports a failed picker without displaying its exception and leaves export reads unopened', async () => {
  const t = await setup()
  t.chooseFile.mockRejectedValue(new Error('private-location; secret-token'))
  await t.exporter.show()
  expect(t.show).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', message: zh.diagnosticExportFailed }))
  expect(JSON.stringify(t.show.mock.calls)).not.toContain('secret-token')
  expect(t.facts).not.toHaveBeenCalled()
  expect(await readdir(t.directory)).toEqual([])
})

it('preserves a non-JSON destination and asks for a JSON file', async () => {
  const t = await setup()
  const file = join(t.directory, 'existing.log')
  await writeFile(file, 'original log')
  t.chooseFile.mockResolvedValue(file)
  await t.exporter.show()
  expect(await readFile(file, 'utf8')).toBe('original log')
  expect(t.facts).not.toHaveBeenCalled()
  expect(t.show).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', message: zh.diagnosticExportFailed }))
})

it('exports only regular generated crash categories and suppresses unrecognized version metadata', async () => {
  const t = await setup()
  await mkdir(t.logs)
  const prefix = 'crash-2026-12-01T12-14-00-000Z-'
  for (const name of ['main.log', 'web-boot.log', 'host.log.tmp', 'private.log']) {
    await writeFile(join(t.logs, prefix + name), 'cookie=private-cookie /private/home fixture-conversation')
  }
  await mkdir(join(t.logs, prefix + 'renderer.log'))
  const facts = { appVersion: '1.2.3+private-api-key', logsDirectory: t.logs, locale: 'en',
    backendPhase: 'error', updatePhase: 'error' } as const
  const exporter = new DesktopDiagnosticExport({ available: t.available, chooseFile: t.chooseFile,
    messages: () => en, show: t.show, facts: () => facts })
  await exporter.show()
  const report = await t.read()
  expect(report.appVersion).toBeNull()
  expect(report.crashReports).toEqual({ status: 'complete', counts: { host: 0, 'web-boot': 1, renderer: 0, main: 1 } })
  const output = await readFile(t.destination, 'utf8')
  for (const privateValue of [t.directory, prefix, 'private-cookie', '/private/home', 'fixture-conversation', 'private-api-key']) {
    expect(output).not.toContain(privateValue)
  }
  expect(Buffer.byteLength(output)).toBeLessThanOrEqual(1024)
})

it('distinguishes a missing log directory from an unreadable inventory', async () => {
  const t = await setup()
  await t.exporter.show()
  expect((await t.read()).crashReports).toEqual({ status: 'complete', counts: { host: 0, 'web-boot': 0, renderer: 0, main: 0 } })
  await writeFile(t.logs, 'a file where the directory was expected')
  await t.exporter.show()
  expect((await t.read()).crashReports).toEqual({ status: 'unavailable' })
})

it('labels exact and partial crash counts at the 256-entry scan limit', async () => {
  const t = await setup()
  await mkdir(t.logs)
  const add = (index: number) => writeFile(join(t.logs, 'crash-2026-12-01T00-00-00-' + String(index).padStart(3, '0') + 'Z-renderer.log'), '')
  for (let index = 0; index < 256; index++) await add(index)
  await t.exporter.show()
  const counts = { host: 0, 'web-boot': 0, renderer: 256, main: 0 }
  expect((await t.read()).crashReports).toEqual({ status: 'complete', counts })
  await add(256)
  await t.exporter.show()
  expect((await t.read()).crashReports).toEqual({ status: 'partial', counts })
  expect((await readFile(t.destination)).byteLength).toBeLessThanOrEqual(1024)
})
