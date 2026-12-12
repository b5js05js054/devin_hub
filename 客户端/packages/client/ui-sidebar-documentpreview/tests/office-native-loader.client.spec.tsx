// @vitest-environment jsdom
/** Real Loader, Sidebar and preview registrations; only native/editor and browser Worker are external fakes. */
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime, RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import * as Resources from '@deepseek-ai/dsh-client-resources/src/client/index.ts'
import * as Sidebar from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/index.ts'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as Preview from '../src/client/index.ts'
import * as Native from './fixtures/office-native-loader/native.tsx'

const workbook = vi.hoisted(() => ({ props: [] as { allowEdit: boolean; forceCalculation: boolean }[] }))
vi.mock('@fortune-sheet/react', () => ({ Workbook: (props: { allowEdit: boolean; forceCalculation: boolean }) => {
  workbook.props.push(props)
  return <table aria-label="Stored worksheet values"><tbody><tr><td>Saved result</td></tr></tbody></table>
} }))
const SESSION = 'office-loader' as SessionId
const ADDRESS_SESSION = 'file-owner' as SessionId
const CATALOG: readonly never[] = []
let runtime: SlotTestRuntime | undefined
let directory: string | undefined

afterEach(async () => {
  await runtime?.dispose()
  runtime = undefined
  // Only remove the private directory acquired by this spec's mkdtemp.
  if (directory !== undefined) await rm(directory, { recursive: true, force: true })
  directory = undefined
  workbook.props.length = 0
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function boot() {
  const rt = await SlotTestRuntime.create()
  runtime = rt
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const animations = Object.getOwnPropertyDescriptor(Element.prototype, 'getAnimations')
  Object.defineProperty(Element.prototype, 'getAnimations', { configurable: true, value: () => [] })
  rt.ctx.effect(() => () => {
    if (animations === undefined) Reflect.deleteProperty(Element.prototype, 'getAnimations')
    else Object.defineProperty(Element.prototype, 'getAnimations', animations)
  })
  rt.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) } } as never)
  rt.ctx.provide('layout', { openRightbar: () => {}, closeRightbar: () => {}, panelInfo: rt.panelInfo } as never)
  rt.ctx.provide('shortcuts', { register: () => () => {}, catalog: { getSnapshot: () => CATALOG, subscribe: () => () => {} } } as never)
  const locale = new LocaleRuntime(rt.ctx)
  rt.ctx.provide('locale', locale)
  rt.slots.installLocale(locale)
  await rt.declare({ rightbar: { kind: 'single', scope: 'root' },
    'conversation.session.header.corner': { kind: 'single', scope: 'session' } })
  await rt.sessions.add({ id: SESSION })
  await rt.sessions.retainFor(rt.ctx, SESSION, { source: 'mainView' }).ready
  const bytes = vi.fn<Context['remote']['workspaceFiles']['readBytes']>(async () => ({ ok: true, value: {
    absolutePath: '/host/source', version: 'v1', offset: 0, eof: true, data: new Uint8Array([1, 2, 3]),
  } }))
  const convert = vi.fn<Context['remote']['officeToPdf']['render']>(async () => ({
    ok: false, error: new RemoteError('document-render/failed', 'Cannot convert fixture', { reason: 'invalid-document' }),
  }))
  rt.remote.provideNamespaces({ workspaceFiles: { readBytes: bytes,
    read: () => { throw new Error('Native Office must not use a text reader') },
    stat: async () => ({ ok: true, value: { absolutePath: '/host/source', version: 'v1', bytes: 3 } }),
  }, officeToPdf: { render: convert, generation: async () => ({ ok: true, value: 'fixture-engine' }) } })
  await rt.ctx.plugin(Loader)
  rt.ctx.loader.builtins.include = Include
  rt.ctx.loader.builtins.resources = Resources
  rt.ctx.loader.builtins.sidebar = Sidebar
  rt.ctx.loader.builtins.preview = Preview
  rt.ctx.loader.builtins['external-native'] = Native
  directory = await mkdtemp(join(tmpdir(), 'office-native-loader-'))
  const configPath = join(directory, 'cordis.yml')
  await copyFile(resolve(import.meta.dirname, 'fixtures/office-native-loader/cordis.yml'), configPath)
  await rt.ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await rt.ctx.loader.await()
  rt.ctx.effect(() => rt.ctx.resources.register({ protocol: 'file', open: async function* () {
    yield { ok: true as const, value: { absolutePath: '/host/source', version: 'v1', bytes: 3 } }
  } }))
  await act(async () => { locale.setLocale('en') })
  const view = rt.renderSlot('rightbar', { width: 600, viewportWidth: 1440, canShow: true })
  const open = (name: string) => { act(() => { rt.ctx.sidebarRight.openResource(sessionFileAddress(ADDRESS_SESSION, name)) }) }
  const entry = (name: string) => {
    const row = [...rt.ctx.loader.entries()].find(item => item.options.name === `cordis:${name}`)
    if (row === undefined) throw new Error(`Missing Loader row ${name}`)
    return row
  }
  return { rt, view, open, entry, bytes, convert }
}

it.each(['docx', 'pptx', 'xlsx'])('routes %s read-only to native with the addressed resource and matching tab controls', async (extension) => {
  const h = await boot()
  h.open(`report.${extension}`)
  const native = await screen.findByRole('article', { name: 'Native read-only preview' })
  expect(native.textContent).toContain(`dsh-resource://file/session/file-owner/report.${extension}`)
  const action = screen.getByRole('button', { name: 'Native presentation' })
  expect(action.getAttribute('data-native-action-tab')).toBe(native.getAttribute('data-native-tab'))
  expect(h.bytes).not.toHaveBeenCalled()
  expect(h.convert).not.toHaveBeenCalled()
  const props = h.rt.ctx.officeNativeFixture.attempts[0]!
  expect(props).not.toHaveProperty('save')
  expect(props).not.toHaveProperty('ctx')
  expect(typeof props.wrap).toBe('boolean')
  expect(typeof props.scrollportRef).toBe('function')
  expect(typeof props.addResource).toBe('function')
  expect(typeof props.setResources).toBe('function')
}, 60_000)

it.each(['docx', 'pptx'])('falls back once for %s, ignores the retired callback, and retries native on reload', async (extension) => {
  const h = await boot()
  h.open(`report.${extension}`)
  await screen.findByRole('article', { name: 'Native read-only preview' })
  const previous = h.rt.ctx.officeNativeFixture.attempts[0]!
  fireEvent.click(screen.getByRole('button', { name: 'Native unavailable' }))
  await waitFor(() => { expect(h.convert).toHaveBeenCalledTimes(1) })
  expect(h.convert.mock.calls[0]?.slice(0, 3)).toEqual([ADDRESS_SESSION, `report.${extension}`, 'foreground'])
  expect(screen.queryByRole('article')).toBeNull()
  expect(h.rt.ctx.officeNativeFixture.retired).toHaveLength(1)
  await screen.findByRole('button', { name: 'Retry' })
  fireEvent.click(screen.getByRole('button', { name: 'Read the file again' }))
  const next = await screen.findByRole('article', { name: 'Native read-only preview' })
  expect(next.getAttribute('data-native-revision')).not.toBe(String(previous.content.kind === 'renderer' ? previous.content.revision : -1))
  act(() => { previous.onNativeUnavailable() })
  expect(screen.getByRole('article')).toBe(next)
  expect(h.convert).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Native unavailable' }))
  await waitFor(() => { expect(h.convert).toHaveBeenCalledTimes(2) })
  act(() => { previous.onNativeUnavailable() })
  expect(screen.queryByRole('article')).toBeNull()
  expect(h.convert).toHaveBeenCalledTimes(2)
}, 60_000)

it('falls back to the original read-only XLSX table without Office conversion', async () => {
  const h = await boot()
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:workbook', revokeObjectURL: () => {} }))
  vi.stubGlobal('Worker', class {
    onmessage: ((event: MessageEvent) => void) | null = null
    terminate() {}
    postMessage() { queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { ok: true, value: {
      sheets: [{ name: 'Budget', celldata: [] }], missingResults: 0, unsupportedFeatures: [],
    } } }))) }
  })
  h.open('report.xlsx')
  await screen.findByRole('article', { name: 'Native read-only preview' })
  fireEvent.click(screen.getByRole('button', { name: 'Native unavailable' }))
  expect(await screen.findByRole('table', { name: 'Stored worksheet values' })).toBeTruthy()
  expect(h.view.container.querySelector('[data-excel-preview]')).not.toBeNull()
  expect(workbook.props.at(-1)).toMatchObject({ allowEdit: false, forceCalculation: false })
  expect(h.bytes).toHaveBeenCalledExactlyOnceWith(ADDRESS_SESSION, 'report.xlsx', {}, expect.any(AbortSignal))
  expect(h.convert).not.toHaveBeenCalled()
}, 60_000)

it.each(['docx', 'pptx'])('keeps the original %s fallback when no native consumer is installed', async (extension) => {
  const h = await boot()
  await act(async () => { await h.entry('external-native').fiber?.dispose() })
  h.open(`report.${extension}`)
  await waitFor(() => { expect(h.convert).toHaveBeenCalledTimes(1) })
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Native presentation' })).toBeNull()
  expect(h.convert.mock.calls[0]?.slice(0, 3)).toEqual([ADDRESS_SESSION, `report.${extension}`, 'foreground'])
  await screen.findByRole('button', { name: 'Retry' })
}, 60_000)

it('retires the native body on tab close and ignores a callback from the closed occurrence', async () => {
  const h = await boot()
  h.open('report.docx')
  await screen.findByRole('article', { name: 'Native read-only preview' })
  const previous = h.rt.ctx.officeNativeFixture.attempts[0]!
  fireEvent.click(screen.getByRole('button', { name: 'Close native preview' }))
  await waitFor(() => { expect(screen.queryByRole('article')).toBeNull() })
  expect(h.rt.ctx.officeNativeFixture.retired).toHaveLength(1)
  act(() => { previous.onNativeUnavailable() })
  expect(h.convert).not.toHaveBeenCalled()
  h.open('report.docx')
  await screen.findByRole('article', { name: 'Native read-only preview' })
  expect(h.rt.ctx.officeNativeFixture.attempts).toHaveLength(2)
  expect(h.convert).not.toHaveBeenCalled()
}, 60_000)

it('restores the legacy fallback on native unload and reattaches after owner HMR', async () => {
  const h = await boot()
  h.open('report.docx')
  await screen.findByRole('article', { name: 'Native read-only preview' })
  await act(async () => { await h.entry('external-native').fiber?.dispose() })
  await waitFor(() => { expect(h.convert).toHaveBeenCalledTimes(1) })
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Native presentation' })).toBeNull()
  await act(async () => { await h.rt.ctx.loader.create({ name: 'cordis:external-native' }); await h.rt.ctx.loader.await() })
  await screen.findByRole('article', { name: 'Native read-only preview' })
  await act(async () => { await h.entry('preview').fiber?.dispose() })
  expect(h.rt.slots.spec('sidebar.right.tab.document.office.native')).toBeUndefined()
  expect(h.rt.slots.entries('sidebar.right.tab.document.office.native')).toHaveLength(0)
  await act(async () => { await h.rt.ctx.loader.create({ name: 'cordis:preview' }); await h.rt.ctx.loader.await() })
  await screen.findByRole('article', { name: 'Native read-only preview' })
  expect(h.rt.slots.entries('sidebar.right.tab.document.office.native')).toHaveLength(1)
}, 60_000)
