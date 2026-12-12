/** Window-local context menus shared by independently mounted UI plugins. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ContextMenus, ContextMenuTarget, ContextMenuIcon, UseContextMenu, MenuResolution } from './types.ts'
import { MenuRegistry } from './registry.ts'
import { createMenuStore } from './store.ts'
import { createContextMenuBindings } from './trigger.ts'
import { MenuOverlay } from './View.tsx'
import { en, zh } from './locales.ts'

export type {
  ContextMenus, ContextMenuTarget, ContextMenuTargetMap, ContextMenuIcon, MenuPoint, MenuAction, MenuActionView,
  MenuContribution, MenuResolution, ContextMenuBindings, ContextMenuTriggerProps, UseContextMenu,
} from './types.ts'
export { createMenuStore } from './store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Typed actions bound to the clicked object. */
    contextMenus: ContextMenus
  }
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface GlobalStandardProps {
    /** Ordinary gesture bindings for an explicit clicked object. */
    useContextMenu: UseContextMenu
  }
  interface SlotMap {
    /** Business-owned icon selected by a registered action. */
    'contextMenu.icon': { kind: 'keyed'; scope: 'root'; inline: true; owner: { icon: ContextMenuIcon } }
    /** Existing component contributions for a target family. */
    'contextMenu.content': { kind: 'keyed'; scope: 'root'; owner: { target: ContextMenuTarget; dismiss: () => void } }
  }
  interface LocaleNamespaceMap {
    /** Menu failure recovery. */
    contextMenu: 'failed'
  }
}

/** Required overlay, copy, and shortcut services. */
export const inject = ['slots', 'locale', 'shortcuts']

/** @param ctx - owning browser context. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('contextMenu', { en, zh }))
  const t = ctx.locale.bind('contextMenu')
  const active = createSnapshotStore<ContextMenuTarget | null>(null)
  const opener = createSnapshotStore<string | null>(null)
  let presentation: ReturnType<ReturnType<typeof createMenuStore>['create']> | undefined
  let occurrence: { resolution: MenuResolution; unsubscribe: () => void } | undefined
  let disposed = false
  let noticeId = 0
  let returnFocus: HTMLElement | null = null
  const notify: ContextMenus['notify'] = (text, success = false, action) => {
    if (disposed) return
    const id = ++noticeId
    presentation?.actions.notify({
      id, text, success,
      ...action === undefined ? {} : {
        action: {
          label: action.label,
          onClick: () => {
            if (disposed || presentation?.getSnapshot().notice?.id !== id) return
            presentation.actions.notify(null)
            try { void Promise.resolve(action.run()).catch(() => { notify(action.failureLabel) }) }
            catch (_error) { notify(action.failureLabel) }
          },
        },
      },
    })
  }
  const registry = new MenuRegistry(message => { notify(message ?? t('failed')) })
  const close = (): void => {
    occurrence?.unsubscribe()
    occurrence?.resolution.dispose()
    occurrence = undefined
    active.set(null)
    opener.set(null)
    presentation?.actions.close()
    if (returnFocus?.isConnected === true) returnFocus.focus({ preventScroll: true })
  }
  const service: ContextMenus = {
    active, opener, registeredKinds: registry.registeredKinds, notify, close,
    register: contribution => registry.register(contribution),
    resolve: target => registry.resolve(target),
    open: (input, point, options) => {
      if (disposed) return
      const target = structuredClone(input)
      close()
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const resolution = registry.resolve(target)
      active.set(target)
      opener.set(options?.opener ?? null)
      presentation?.actions.open(target, point)
      const publish = (): void => { presentation?.actions.items(resolution.source.getSnapshot()) }
      occurrence = { resolution, unsubscribe: resolution.source.subscribe(publish) }
      publish()
    },
  }
  ctx.provide('contextMenus', service)
  const bindings = createContextMenuBindings(service.open, () => !disposed)
  ctx.slots.provideRoot({ props: { useContextMenu: () => bindings } })
  const handle = createMenuStore()
  const store: typeof handle = {
    ...handle,
    create: () => { presentation ??= handle.create(); return presentation },
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'context-menu', store,
    children: {
      'contextMenu.icon': { kind: 'keyed', scope: 'root', inline: true },
      'contextMenu.content': { kind: 'keyed', scope: 'root' },
    },
    inject: () => ({
      hooks: { catalog: ctx.shortcuts.catalog }, close,
      select: (id: string) => {
        const selected = occurrence?.resolution
        occurrence?.unsubscribe()
        occurrence = undefined
        active.set(null)
        opener.set(null)
        presentation?.actions.close()
        selected?.select(id)
        selected?.dispose()
        if (returnFocus?.isConnected === true) returnFocus.focus({ preventScroll: true })
      },
    }),
  }, MenuOverlay))
  ctx.effect(() => () => { close(); disposed = true; registry.dispose() })
}
