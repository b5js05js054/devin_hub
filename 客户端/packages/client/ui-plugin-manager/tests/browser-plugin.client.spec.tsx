// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import type { BundleInfo, PluginEntryId, PluginInfo } from '@deepseek-ai/dsh-api-remotes/client'
import { apply as provideModules, createClientModuleSystem, type ClientModuleLoaderTarget, type WebBootEntry, type WebBootGraph } from '@deepseek-ai/dsh-client-modules/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ILayout, PanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { allowAllAccess, SlotTestRuntime, TestRemote, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import * as settings from '@deepseek-ai/dsh-client-ui-settings/client'
import * as resources from '@deepseek-ai/dsh-client-resources/client'
import { apply, inject, NS, PANEL_ID } from '../src/client/index.ts'
import { PluginManagerPage } from '../src/client/PluginManagerPage.tsx'
import { PluginRefreshToast, type PluginRefreshToastFace } from '../src/client/PluginRefreshToast.tsx'
import { PluginsPanelIcon } from '../src/client/PluginsPanelIcon.tsx'
import type { PluginManagerFace } from '../src/client/manager-store.ts'

usePinnedBrowserLanguages('zh-CN')
beforeEach(() => { localStorage.clear() })
afterEach(cleanup)

async function bench(runtime?: SlotTestRuntime) {
  const ctx = runtime?.ctx ?? new Context()
  if (runtime === undefined) {
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(SlotRegistry).await()
  }
  const moduleId = '@deepseek-ai/dsh-client-modules'
  const moduleRow: WebBootEntry = { id: moduleId, rev: 'r0', url: '/modules.js' }
  const graph = (entry?: WebBootEntry): WebBootGraph => ({
    rev: entry === undefined ? 'r0' : 'r1',
    release: { version: '0.2.2-rc.7' },
    entries: entry === undefined ? [moduleRow] : [moduleRow, entry],
    batches: [
      { phase: 'bootstrap', rev: moduleRow.rev, url: moduleRow.url, entries: [moduleId] },
      ...entry === undefined ? [] : [{ phase: 'application' as const, rev: entry.rev, url: entry.url, entries: [entry.id] }],
    ],
  })
  const target: ClientModuleLoaderTarget = {
    mode: 'queue', pendingQueue: [], load() {},
    create: options => createClientModuleSystem(target, { id: moduleId, exports: { inject: ['loader'], apply: provideModules } }, options),
  }
  const loadBundle = vi.fn<(url: string) => Promise<void>>()
  const modules = target.create({ boot: graph(), staticModules: {}, loadBundle })
  await ctx.plugin(Loader).await()
  ctx.loader.internal = modules as never
  await modules.entries.start(ctx.loader, modules.manifest)
  await ctx.plugin(resources).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  ctx.slots.installLocale(locale)
  class LocaleHolder extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'localeHolder')
    }
  }
  new LocaleHolder(ctx)
  const list = vi.fn(() => Promise.resolve({ ok: true as const, value: { entries: [], managementAvailable: true } }))
  const listBundles = vi.fn(async (): Promise<{ ok: true; value: BundleInfo[] }> => ({ ok: true, value: [] }))
  const listPlugins = vi.fn(async (): Promise<{ ok: true; value: PluginInfo[] }> => ({ ok: true, value: [] }))
  const rejectHostWrite = vi.fn(() => { throw new Error('A page retry must never write to the Host') })
  const remote = runtime?.remote ?? new TestRemote(ctx)
  remote.provideNamespaces({
    settings: { describe: vi.fn(async () => ({ ok: true as const, value: { writable: true, hasDocument: true, namespaces: [] } })) },
    pluginInventory: { list },
    pluginRegistryProbe: { fastest: vi.fn(async () => ({ ok: true as const, value: null })) },
    pluginManager: {
      sessionCapabilities: vi.fn(async (sessionId: string) => ({ ok: true as const, value: {
        sessionId, live: true as const, preset: { status: 'selected' as const, id: 'alpha' }, mode: 'native' as const,
        visible: ['alpha'], direct: ['alpha'], nested: [], discoverable: [], restricted: [], runtimeDependencies: { ptcRuntime: 'not-required' as const },
      } })),
      listBundles, listPlugins,
      readBundleDetail: vi.fn<Context['remote']['pluginManager']['readBundleDetail']>(async () => ({
        ok: true, value: { status: 'none' },
      })),
      install: rejectHostWrite, uninstall: rejectHostWrite,
      setBundleEnabled: rejectHostWrite, setPluginEnabled: rejectHostWrite,
      registries: vi.fn(() => Promise.resolve({ ok: true as const, value: { registry: null, fallbackRegistries: [], resolved: null } })),
    },
  })
  const panelInfo = createSnapshotStore<PanelInfo>({ activePanelId: null })
  const selectPanel = vi.fn<ILayout['selectPanel']>((activePanelId) => { panelInfo.set({ activePanelId }) })
  ctx.provide('layout', { panelInfo, selectPanel, beginNavigation: () => new AbortController().signal,
    toggleSidebar: vi.fn(), openRightbar: vi.fn(), closeRightbar: vi.fn() })
  await ctx.plugin(settings).await()
  return { ctx, slots: ctx.get('slots') as SlotRegistry, locale, list, remote, selectPanel, panelInfo,
    graph, modules, target, loadBundle, listBundles, listPlugins, rejectHostWrite }
}

function declare(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: {
      'main': { kind: 'keyed', scope: 'root' },
      'shell.overlay': { kind: 'list', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
}

describe('ui-plugin-manager browser plugin', () => {
  it('shows a current-page download failure and retries the same plugin without a Host operation', async () => {
    const runtime = await SlotTestRuntime.create()
    onTestFinished(() => runtime.dispose())
    const b = await bench(runtime)
    const plugin = { id: 'dsh-browser-test', rev: 'r1', url: '/browser-test.js' }
    const entryId = 'include:browser-test' as PluginEntryId
    b.listBundles.mockResolvedValue({ ok: true, value: [{
      name: plugin.id, version: '1.0.0', official: false, availability: 'profile', enabled: true,
      installed: true, optional: false, removable: true, overrides: [],
      rows: [{ rowId: 'browser-test', moduleName: plugin.id, entryId }],
    }] })
    b.listPlugins.mockResolvedValue({ ok: true, value: [{
      entryId, moduleName: plugin.id, enabled: true, fiberPhase: 'active', patchId: 'browser-test',
    }] })
    b.locale.setLocale('en')
    await runtime.declare({ main: { kind: 'keyed', scope: 'root' } })
    await runtime.mount({ inject: [...inject], apply })
    const { view } = runtime.renderSlot('main', {}, { entryKey: PANEL_ID })
    await view.findByText('Enabled in profile')
    expect(view.queryByRole('alert')).toBeNull()

    b.loadBundle.mockRejectedValue(new Error('browser bundle unavailable'))
    await act(async () => { await b.modules.entries.sync(b.graph(plugin)) })
    expect(view.getByRole('alert').textContent).toContain('on this page')
    expect(view.getByText(/browser bundle unavailable/)).toBeTruthy()
    expect(view.getByText('Enabled in profile')).toBeTruthy()
    expect(view.getByRole('button', { name: 'Retry this page' })).toBeTruthy()

    await act(async () => { b.locale.setLocale('zh') })
    expect(view.getByRole('alert').textContent).toContain('在此页面同步失败')
    expect(view.getByText('已在配置中启用')).toBeTruthy()
    b.loadBundle.mockRejectedValue(new Error('browser still offline'))
    await act(async () => { fireEvent.click(view.getByRole('button', { name: '重试此页面同步' })) })
    await view.findByText(/browser still offline/)
    expect(view.queryByText(/browser bundle unavailable/)).toBeNull()

    await act(async () => { b.locale.setLocale('en') })
    fireEvent.click(view.getByRole('button', { name: /dsh-browser-test/ }))
    expect(view.getByText('Running')).toBeTruthy()
    const retry = view.getByRole('button', { name: 'Retry this page' })
    b.loadBundle.mockClear()
    let releaseDownload!: () => void
    const download = new Promise<void>((resolve) => { releaseDownload = resolve })
    let activated = false
    b.loadBundle.mockImplementation(async () => {
      await download
      b.target.load({ id: plugin.id, factory: () => ({ apply() { activated = true } }) })
    })
    try {
      fireEvent.click(retry)
      await view.findByText('Syncing plugins on this page…')
      const pendingRetry = view.queryByRole<HTMLButtonElement>('button', { name: 'Retry this page' })
      expect(pendingRetry === null || pendingRetry.disabled).toBe(true)
      fireEvent.click(pendingRetry ?? retry)
    } finally {
      releaseDownload()
    }
    await vi.waitFor(() => { expect(activated).toBe(true) })
    expect(view.getAllByText('Enabled in profile').length).toBeGreaterThan(0)
    await vi.waitFor(() => { expect(view.queryByText('Syncing plugins on this page…')).toBeNull() })
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.queryByRole('button', { name: 'Retry this page' })).toBeNull()
    expect(view.getByText('Running')).toBeTruthy()
    expect(b.loadBundle.mock.calls).toEqual([[plugin.url]])
    expect(b.rejectHostWrite).not.toHaveBeenCalled()
    expect(b.list).toHaveBeenCalledOnce()
    expect(b.listBundles).toHaveBeenCalledOnce()
    expect(b.listPlugins).toHaveBeenCalledOnce()
  })

  it('reads only the explicitly addressed Session and releases capability data on plugin unload', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const address = 'dsh-resource://session-capabilities/alpha-session?read=0'
    const abort = new AbortController()
    const source = b.ctx.resources.source(address)
    const unsubscribe = source.subscribe(() => {})
    onTestFinished(() => { unsubscribe(); abort.abort() })
    await vi.waitFor(() => { expect(source.getSnapshot()).toMatchObject({ status: 'live', value: { sessionId: 'alpha-session', visible: ['alpha'] } }) })
    await fiber.dispose()
    expect(source.getSnapshot()).toMatchObject({ status: 'none', value: undefined })
  })

  it('resets bundle selection when leaving Plugins and releases its panel observer with the registration', async () => {
    const b = await bench()
    const removeRoot = declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const entry = b.slots.entries('main')[0]!
    assert(entry.store && 'create' in entry.store)
    const navigation = entry.store.create()
    expect(navigation.getSnapshot()).toEqual({ tab: 'installed', view: { kind: 'list' } })
    b.ctx.pluginNavigation.openBundle('dsh-navigation-test')
    expect(b.panelInfo.getSnapshot().activePanelId).toBe(PANEL_ID)
    expect(navigation.getSnapshot()).toEqual({ tab: 'installed', view: { kind: 'package', name: 'dsh-navigation-test' } })
    b.selectPanel(null)
    expect(navigation.getSnapshot()).toEqual({ tab: 'installed', view: { kind: 'list' } })
    b.selectPanel(PANEL_ID)
    expect(navigation.getSnapshot()).toEqual({ tab: 'installed', view: { kind: 'list' } })
    assert(navigation.actions.setView)
    navigation.actions.setView({ kind: 'more' })
    b.selectPanel(null)
    expect(navigation.getSnapshot()).toEqual({ tab: 'installed', view: { kind: 'list' } })
    b.ctx.pluginNavigation.openBundle('dsh-navigation-test')
    removeRoot()
    b.selectPanel(null)
    expect(navigation.getSnapshot()).toEqual({ tab: 'installed', view: { kind: 'package', name: 'dsh-navigation-test' } })
  })

  it('shares refresh failures with the overlay after navigation and releases both registrations across reloads', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries('shell.overlay')).toHaveLength(0)
    const removeRoot = declare(b.slots)
    const mainInjected: object = b.slots.entries('main')[0]!.inject!()
    const face = mainInjected as PluginManagerFace
    const overlayInjected: object = b.slots.entries('shell.overlay')[0]!.inject!()
    const overlay = overlayInjected as PluginRefreshToastFace
    expect(overlay.hooks.pluginManager).toBe(face.hooks.pluginManager)
    face.ensure()
    await vi.waitFor(() => { expect(face.hooks.pluginManager.getSnapshot().status).toBe('ready') })
    b.selectPanel(PANEL_ID)
    b.list.mockRejectedValueOnce(new Error('offline'))
    face.refresh()
    b.selectPanel(null)
    await vi.waitFor(() => { expect(overlay.hooks.pluginManager.getSnapshot().notice?.kind).toBe('refresh-failed') })
    overlay.dismissNotice()
    expect(face.hooks.pluginManager.getSnapshot().notice).toBeNull()
    removeRoot()
    expect(b.slots.entries('shell.overlay')).toHaveLength(0)
    expect(b.slots.entries('main')).toHaveLength(0)
    declare(b.slots)
    const remountedInjected: object = b.slots.entries('shell.overlay')[0]!.inject!()
    expect((remountedInjected as PluginRefreshToastFace).hooks.pluginManager).toBe(face.hooks.pluginManager)
    await fiber.dispose()
    expect(b.slots.entries('shell.overlay')).toHaveLength(0)
    expect(b.slots.entries('main')).toHaveLength(0)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const reloadedInjected: object = b.slots.entries('shell.overlay')[0]!.inject!()
    expect((reloadedInjected as PluginRefreshToastFace).hooks.pluginManager).not.toBe(face.hooks.pluginManager)
    expect((reloadedInjected as PluginRefreshToastFace).hooks.pluginManager.getSnapshot().notice).toBeNull()
  })

  it('declares only the services the page and its Remote methods use', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.pluginManager', 'remote.pluginInventory', 'remote.pluginRegistryProbe', 'configForms', 'layout', 'resources', 'modules'])
  })

  it('registers the sidebar entry and its page, which reads the Host only once rendered and follows Host changes', async () => {
    const b = await bench()
    declare(b.slots)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()

    b.ctx.pluginNavigation.openBundle('dsh-navigation-test')
    expect(b.selectPanel).toHaveBeenCalledWith(PANEL_ID)
    const entry = b.slots.entries('main')[0]!
    assert(entry.store && 'create' in entry.store)
    expect(entry.store.create().getSnapshot()).toEqual({ tab: 'installed', view: { kind: 'package', name: 'dsh-navigation-test' } })
    expect(entry.component).toBe(PluginManagerPage)
    expect(entry.options).toMatchObject({ key: PANEL_ID })
    expect(entry.locale).toBe(NS)
    // The sidebar entry addresses the page by the same id and speaks the dictionary.
    const icon = b.slots.entries('sidebar.panellist')[0]!
    expect(icon.component).toBe(PluginsPanelIcon)
    const unread = () => { throw new Error('The sidebar icon must not read application state') }
    const glyph = render(<PluginsPanelIcon size={18} active={false}
      usePanelInfo={unread} useSessions={unread} useSessionStatus={unread} useSessionRetainInfo={unread}
      useWorkspaces={unread} useResource={unread} {...allowAllAccess}
      useContextMenu={() => ({ getTriggerProps: () => ({}) })}
      useMediaQuery={() => false}
      useMobile={() => false} />)
    expect(glyph.container.querySelector('svg')?.getAttribute('width')).toBe('18')
    expect(icon.options).toMatchObject({ id: PANEL_ID, order: 0 })
    expect(icon.locale).toBe(NS)
    expect(resolveSlotLabel(icon.options.label)).toBe('插件')
    // The page declares the slots a plugin's configuration arrives through, and binds their projection beside its state.
    expect(b.slots.spec('plugins.add.actions')).toMatchObject({ kind: 'list', scope: 'root' })
    expect(b.slots.spec('plugins.item')).toMatchObject({ kind: 'list', scope: 'root' })
    expect(b.slots.spec('plugins.bundle.config')).toMatchObject({ kind: 'keyed', scope: 'root' })
    expect(b.slots.spec('plugins.row.config')).toMatchObject({ kind: 'keyed', scope: 'root' })
    for (const name of ['plugins.detail.actions', 'plugins.detail.badge', 'plugins.detail.section'] as const) {
      expect(b.slots.spec(name)).toMatchObject({ kind: 'list', scope: 'root' })
    }
    const injected: object = entry.inject!()
    const face = injected as PluginManagerFace
    const overlay = b.slots.entries('shell.overlay')[0]!
    expect(overlay.component).toBe(PluginRefreshToast)
    expect(overlay.options).toMatchObject({ id: 'plugin-manager.refresh-toast' })
    expect(overlay.locale).toBe(NS)
    const overlayInjected: object = overlay.inject!()
    const overlayFace = overlayInjected as PluginRefreshToastFace
    expect(overlayFace.hooks.pluginManager).toBe(face.hooks.pluginManager)
    expect(overlayFace.dismissNotice).toBe(face.dismissNotice)
    expect(Object.keys(overlayFace).sort()).toEqual(['dismissNotice', 'hooks'])
    expect(Object.keys(overlayFace.hooks)).toEqual(['pluginManager'])
    const text = { en: 'Local tools', zh: '本地工具' }
    expect(face.resolveText(text)).toBe('本地工具')
    b.locale.setLocale('en')
    expect(face.resolveText(text)).toBe('Local tools')
    b.locale.setLocale('zh')
    expect(face.hooks.configLedger.getSnapshot()).toEqual({ items: [], bundles: new Set(), rows: new Set() })
    // A Host change before the first render is not a reason to read.
    b.remote.emit('plugin-manager/changed', [{ reason: 'install' }])
    b.ctx.emit('connection/reset')
    await Promise.resolve()
    expect(b.list).not.toHaveBeenCalled()
    face.ensure()
    await vi.waitFor(() => { expect(face.hooks.pluginManager.getSnapshot().status).toBe('ready') })
    expect(b.list).toHaveBeenCalledTimes(1)
    b.remote.emit('plugin-manager/changed', [{ reason: 'bundle' }])
    await vi.waitFor(() => { expect(b.list).toHaveBeenCalledTimes(2) })
    b.ctx.emit('connection/reset')
    await vi.waitFor(() => { expect(b.list).toHaveBeenCalledTimes(3) })

    // Install output folds into an open run only.
    face.openInstall()
    face.editInstallSpec('pkg')
    b.remote.emit('plugin-manager/install-log', [{ jobId: 'j', argv: ['pnpm', 'add', 'pkg'], cwd: '/p', stream: 'stdout', text: 'early' }])
    b.remote.emit('plugin-manager/install-state', [{ requestId: 'foreign', phase: 'installing' }])
    expect(face.hooks.pluginManager.getSnapshot().install.runs).toEqual([])

    await fiber.dispose()
    expect(b.ctx.get('pluginNavigation')).toBeUndefined()
    expect(b.slots.entries('main')).toHaveLength(0)
    expect(b.slots.entries('shell.overlay')).toHaveLength(0)
    expect(b.slots.entries('sidebar.panellist')).toHaveLength(0)
    b.remote.emit('plugin-manager/changed', [{ reason: 'install' }])
    await Promise.resolve()
    expect(b.list).toHaveBeenCalledTimes(3)
  })
})
