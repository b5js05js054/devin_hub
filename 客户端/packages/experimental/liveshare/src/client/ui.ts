/** Optional owner controls and authenticated viewer resource registration; no transport or login is created here. */
import type { Context } from '@deepseek-ai/cordis'
import { defineStore } from '@deepseek-ai/dsh-client-store'
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IdentityTriple } from '@deepseek-ai/dsh-experimental-liveshare-protocol'
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-experimental-liveshare/remote'
import type { ShareId, SharePermissions } from '../types.ts'
import { OwnerShare } from './OwnerShare.tsx'
import { ViewerPanel, ViewerIcon } from './ViewerPanel.tsx'
import { viewerResource } from './resource.ts'
import { en, zh, type LiveShareKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { liveshare: LiveShareKey }
}

interface OwnerState {
  shareId: ShareId | null
  phase: 'idle' | 'granting' | 'granted' | 'stopping' | 'stopped' | 'grantFailed' | 'stopFailed'
}

/** @returns nonpersistent per-Session share-management interaction state, never remote Session data. */
export function createOwnerShareStore() {
  return defineStore({
    init: (): OwnerState => ({ shareId: null, phase: 'idle' }),
    actions: {
      remember(state, shareId: ShareId) { state.shareId = shareId },
      phase(state, phase: OwnerState['phase']) { state.phase = phase },
      stopped(state) { state.shareId = null; state.phase = 'stopped' },
    },
  })
}

/** Commands injected into the owner controls; identity fields select a grant, never authenticate a reader. */
export interface OwnerShareInjected {
  grant(this: void, shareId: ShareId | null, actor: IdentityTriple, permissions: SharePermissions): void
  stop(this: void, shareId: ShareId): void
}

type OwnerActions = BoundActions<ReturnType<typeof createOwnerShareStore>>
type ShareRemote = TypertClientRemote['liveshareShares']

function registerOwner(ctx: Context, remote: ShareRemote): void {
  const store = createOwnerShareStore()
  const pending = new Map<SessionId, Promise<void>>()
  const lifetime = new AbortController()
  ctx.effect(() => async () => {
    lifetime.abort()
    await Promise.all(pending.values())
  }, 'liveshare: settle owner operations')
  const run = (sessionId: SessionId, work: () => Promise<void>): void => {
    if (lifetime.signal.aborted || pending.has(sessionId)) return
    const result = work().finally(() => { pending.delete(sessionId) })
    pending.set(sessionId, result)
  }
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'liveshare-share', order: -7, locale: 'liveshare', store,
    inject: (sessionId: SessionId, actions: OwnerActions): OwnerShareInjected => ({
      grant: (shareId, actor, permissions) => { run(sessionId, async () => {
        actions.phase('granting')
        try {
          if (shareId === null) {
            const created = await remote.create({ sessionId })
            if (!created.ok) { actions.phase('grantFailed'); return }
            shareId = created.value.shareId
            actions.remember(shareId)
          }
          if (lifetime.signal.aborted) return
          const granted = await remote.grant({ shareId, actor, permissions })
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- Disposal can run during the grant await.
          if (!lifetime.signal.aborted) actions.phase(granted.ok ? 'granted' : 'grantFailed')
        } catch (_unconfirmedGrant) {
          if (!lifetime.signal.aborted) actions.phase('grantFailed')
        }
      }) },
      stop: (shareId) => { run(sessionId, async () => {
        actions.phase('stopping')
        try {
          const stopped = await remote.revoke({ shareId })
          if (lifetime.signal.aborted) return
          if (stopped.ok) actions.stopped()
          else actions.phase('stopFailed')
        } catch (_unconfirmedStop) {
          if (!lifetime.signal.aborted) actions.phase('stopFailed')
        }
      }) },
    }),
  }, OwnerShare))
}

/** UI dependencies stay separate from the projection-only browser service. */
export const inject = ['slots', 'locale', 'liveshareClient']

/** @param ctx - existing Client data, locale and slot services. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('liveshare', { en, zh }), 'liveshare: UI dictionaries')
  ctx.inject(['remote'], async (owner) => {
    // A viewer joins before this UI boots; its carrier never receives owner management methods.
    if (owner.get('liveshareViewer') !== undefined) return
    const contribution = await import('@deepseek-ai/dsh-experimental-liveshare/remote')
    const unmount = await owner.remote.$mount(contribution.default)
    owner.inject(['remote.liveshareShares'], (scope) => { registerOwner(scope, scope.remote.liveshareShares) })
    return unmount
  })
  ctx.inject(['liveshareViewer', 'resources'], (viewer) => {
    const target = viewer.liveshareViewer
    const address = `dsh-resource://liveshare/session/${encodeURIComponent(target.sessionId)}`
    viewer.effect(() => viewer.resources.register(viewerResource(viewer.liveshareClient, target, address)),
      'liveshare: authenticated viewer resource')
    viewer.slots.inject('main', () => {
      const release = viewer.slots.register({
        name: 'main', key: 'liveshare', locale: 'liveshare', inject: () => ({ address }),
      }, ViewerPanel)
      const navigation = viewer.inject(['layout'], (scope) => { scope.layout.selectPanel('liveshare' as MainPanelId) })
      return () => { void navigation.dispose(); release() }
    })
    const t = viewer.locale.bind('liveshare')
    viewer.slots.inject('sidebar.panellist', () => viewer.slots.register({
      name: 'sidebar.panellist', id: 'liveshare', locale: 'liveshare', label: () => t('viewer.title'),
    }, ViewerIcon))
  })
}
