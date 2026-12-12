/**
 * Plugin manager, browser half: the **Plugins** entry of the sidebar and the
 * management page it opens in the main column. The page installs, enables,
 * disables, and removes the bundles of the Host's profile through the
 * `pluginManager` Remote and switches their rows in the profile's user layer.
 * A plugin that carries its own configuration renders it on this page through
 * the slots the page declares (`slot-contract.ts`).
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-modules/client'
import z from '@deepseek-ai/schemastery'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the root `main` keyed slot the page registers into, declared by
// ui-layout with the panel id brand, and the `sidebar.panellist` list the
// entry registers into, declared by ui-sidebar.
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the ctx.remote Context merge and the forwarded-event key face.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
// Type-only: the forwarded events' own declaration (`$on`'s key face resolves
// through the owning package's client-safe types subpath).
import type {} from '@deepseek-ai/dsh-plugin-manager/types'
import { PluginDescription, type DescriptionInjected } from './PluginDescription.tsx'
import { detailResourceProvider } from './detail-resource.ts'
import { PluginManagerPage } from './PluginManagerPage.tsx'
import { PluginRefreshToast, type PluginRefreshToastFace } from './PluginRefreshToast.tsx'
import { PluginsPanelIcon } from './PluginsPanelIcon.tsx'
import { BuiltinConfiguration, type BuiltinInjected, type BuiltinTab } from './BuiltinConfiguration.tsx'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { configLedgerSource } from './config-ledger.ts'
import { tabLedgerSource } from './tab-ledger.ts'
import { capabilityResourceProvider } from './capability-resource.ts'
import { PluginManagerController } from './manager-store.ts'
import { en, zh, type PluginManagerLocaleKey } from './locales.ts'
import { createNavigationStore } from './navigation-store.ts'
import type {} from './slot-contract.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Cross-plugin navigation to the Plugins panel. */
    pluginNavigation: {
      /**
       * Open a bundle's details without changing the current Session.
       * An absent bundle displays the plugin list after loading.
       * @param packageName - npm package name of the bundle.
       */
      openBundle(packageName: string): void
      /** Open the plugin list without changing the current Session. */
      openList(): void
    }
  }
}

export type { PluginManagerPageProps } from './PluginManagerPage.tsx'
export type { ConfigLedger, OfficialItem } from './config-ledger.ts'
export type { PluginManagerFace } from './manager-store.ts'
export type { PluginManagerLocaleKey } from './locales.ts'
export type {
  ConfigPageForm, PluginActivationOwnerProps, PluginAddActionsProps, PluginTabInstall, PluginTabProps,
  PluginConfigViewProps, PluginDetailProps, PluginPackageRef, PluginRowRef, PluginsSubject,
} from './slot-contract.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Plugin manager tab copy. */
    'pluginManager': PluginManagerLocaleKey
  }
}

/** Explicit ownership switch when the profile stops mounting the legacy Settings plugins page. */
export interface Config { readonly unifiedConfiguration?: boolean }
/** Client Loader configuration; old profiles retain the original Settings slot owner. */
export const Config: z<Config> = z.object({ unifiedConfiguration: z.boolean().default(false) })

/** Dictionary namespace owned by this plugin. */
export const NS = 'pluginManager'

/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'plugins' as MainPanelId

/** Services required by the sidebar registration and the Remote methods; the inventory says whether the Host manages a profile. */
export const inject = ['slots', 'locale', 'remote', 'remote.pluginManager', 'remote.pluginInventory', 'remote.pluginRegistryProbe', 'configForms', 'layout', 'resources', 'modules']

/**
 * Contribute the Plugins entry to the sidebar with the management page it
 * opens, and keep it current on the Host's change events.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext, config: Config = {}): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-plugin-manager: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.resources.register(capabilityResourceProvider(ctx.remote.pluginManager)), 'ui-plugin-manager: Session capabilities')
  ctx.effect(() => ctx.resources.register(detailResourceProvider((name, language) => ctx.remote.pluginManager.readBundleDetail(name, language))), 'ui-plugin-manager: detail resources')
  ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
    name: 'plugins.detail.section', id: 'plugin-description', order: -100, locale: NS,
    inject: (): DescriptionInjected => ({
      hooks: { detailLocale: ctx.locale },
      imageUrl: (bundle, document, path, language) => {
        if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(path)) return undefined
        return new URL(`api/plugin-manager/detail-file?${new URLSearchParams({ bundle, document, path, language })}`, globalThis.document.baseURI).href
      },
    }),
  }, PluginDescription))
  if (config.unifiedConfiguration === true) ctx.slots.inject('plugins.tab', () => {
    let version = -1, revision = -1
    let snapshot: readonly BuiltinTab[] = []
    return ctx.slots.register({
      name: 'plugins.tab', id: 'configuration', order: 100, locale: NS, label: () => t('configurationTab'),
      children: { 'settings.plugins.tab': { kind: 'list', scope: 'root' } },
      inject: (): BuiltinInjected => ({ hooks: { builtinTabs: {
        getSnapshot: () => {
          const next = ctx.slots.getVersion('settings.plugins.tab'), language = ctx.locale.getSnapshot().revision
          if (version !== next || revision !== language) {
            version = next
            revision = language
            snapshot = ctx.slots.entries('settings.plugins.tab').flatMap((entry) => {
              const id = entry.options.id
              return id === undefined ? [] : [{ id, label: resolveSlotLabel(entry.options.label) ?? id }]
            })
          }
          return snapshot
        },
        subscribe: (listener) => {
          const off = ctx.slots.subscribe('settings.plugins.tab', listener), locale = ctx.locale.subscribe(listener)
          return () => { off(); locale() }
        },
      } } }),
    }, BuiltinConfiguration)
  })
  const controller = new PluginManagerController(ctx)
  ctx.effect(() => () => { controller.dispose() }, 'ui-plugin-manager: controller')
  // The Host says when what is installed, enabled, or composed changed — from
  // this page, the CLI, or another browser — and streams install output.
  ctx.effect(() => {
    // A page never rendered holds no snapshot to refresh.
    const refresh = (): void => {
      if (controller.getSnapshot().status !== 'idle') void controller.load()
    }
    const disposers = [
      ctx.remote.$on('plugin-manager/changed', refresh),
      ctx.remote.$on('plugin-manager/install-log', (chunk) => { controller.appendLog(chunk) }),
      ctx.remote.$on('plugin-manager/install-state', (progress) => { controller.installProgress(progress) }),
      ctx.on('connection/reset', refresh),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'ui-plugin-manager: host invalidations')

  // The page is a global panel: it belongs to the profile, not to a Session,
  // and the sidebar's entry selects it. What is installed and switched on is
  // the page's own; a plugin's configuration arrives through the slots the
  // page declares here, so the page never names a configurable plugin.
  const configLedger = configLedgerSource(ctx)
  const face = controller.inject(configLedger, tabLedgerSource(ctx), text => ctx.locale.resolveText(text))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'plugin-manager.refresh-toast', locale: NS,
    inject: (): PluginRefreshToastFace => ({
      hooks: { pluginManager: face.hooks.pluginManager },
      dismissNotice: face.dismissNotice,
    }),
  }, PluginRefreshToast))
  ctx.slots.inject('main', function* () {
    const handle = createNavigationStore(), instance = handle.create()
    const store: typeof handle = { ...handle, create: () => instance }
    yield ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      store,
      inject: () => ({
        ...face,
        hooks: { ...face.hooks, clientSync: ctx.modules.entries.state },
        retryClient: () => { void ctx.modules.entries.retry().catch((error: unknown) => { ctx.logger.error(error) }) },
      }),
      children: {
        'plugins.add.actions': { kind: 'list', scope: 'root' },
        'plugins.tab': { kind: 'list', scope: 'root' },
        'plugins.item': { kind: 'list', scope: 'root' },
        'plugins.bundle.activation': { kind: 'keyed', scope: 'root' },
        'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
        'plugins.row.config': { kind: 'keyed', scope: 'root' },
        'plugins.detail.actions': { kind: 'list', scope: 'root' },
        'plugins.detail.badge': { kind: 'list', scope: 'root' },
        'plugins.detail.section': { kind: 'list', scope: 'root' },
      },
    }, PluginManagerPage)
    yield ctx.layout.panelInfo.subscribe(() => {
      if (ctx.layout.panelInfo.getSnapshot().activePanelId !== PANEL_ID) instance.actions.setView({ kind: 'list' })
    })
    const disposeNavigation = ctx.reflect.provide('pluginNavigation', {
      openList: () => { ctx.layout.selectPanel(PANEL_ID); instance.actions.setTab('installed'); instance.actions.setView({ kind: 'list' }) },
      openBundle: (packageName: string) => {
        ctx.layout.selectPanel(PANEL_ID)
        instance.actions.setTab('installed')
        instance.actions.setView({ kind: 'package', name: packageName })
      },
    })
    yield () => { void disposeNavigation() }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 0,
    label: () => t('panel'),
    locale: NS,
  }, PluginsPanelIcon))

}
