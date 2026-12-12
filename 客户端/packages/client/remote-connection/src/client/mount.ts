/** Private generated-Remote mount and owner-scoped settings registration. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-remote-connection/remote'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { RemoteConnectionController } from './remote-connection-controller.ts'
import { LoginLinkController } from './login-link-controller.ts'
import { PairingApproval } from './pairing-approval.ts'
import { requestsResource } from './pairing-resource.ts'
import { PairingToast, type PairingInjected } from './PairingRequests.tsx'
import { LoginLinkToast } from './LoginLinkToast.tsx'
import { RemoteConnectionSection } from './RemoteConnectionSection.tsx'
import { RemoteConnectionSettings } from './RemoteConnectionSettings.tsx'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'

/** Services used by this optional browser entry. */
export const inject = ['slots', 'locale', 'remote', 'remoteAccess', 'resources']

function registerUi(ctx: Context): void {
  const remote = ctx.remote.remoteConnection
  const controller = new RemoteConnectionController(remote)
  let loginAddress: string | null = null
  const link = new LoginLinkController(remote, writeClipboard,
    () => controller.store.getSnapshot().deployment?.url ?? null, () => loginAddress !== null)
  const pairing = requestsResource(remote)
  const approval = new PairingApproval(remote, id => pairing.confirmed(id))
  const approvalFace: PairingInjected = {
    hooks: { approval: approval.state },
    decide: (id, decision) => approval.decide(id, decision),
    dismiss: () => { approval.dismiss() },
  }
  const invitationFace = controller.inject()
  const linkFace = link.inject()
  const face = { ...invitationFace, ...linkFace, ...approvalFace,
    hooks: { ...invitationFace.hooks, ...linkFace.hooks, ...approvalFace.hooks } }
  ctx.effect(() => () => controller.dispose(), 'remote-connection: invitation lifetime')
  ctx.effect(() => () => link.dispose(), 'remote-connection: login link')
  ctx.effect(() => controller.store.subscribe(() => {
    const deployment = controller.store.getSnapshot().deployment
    const address = deployment?.loginUrlAllowed ? deployment.url : null
    if (address === loginAddress) return
    loginAddress = address
    link.invalidate()
    if (address !== null) void link.load()
  }), 'remote-connection: login address')
  ctx.on('connection/reset', () => { link.invalidate(); void controller.reconnect() })
  const t = ctx.locale.bind('remoteConnection')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'remote-connection', order: 25, label: () => t('title'),
    inject: () => ({ onLeave: () => { link.resetCopyWarning() } }),
    children: {
      'settings.remoteConnection.content': { kind: 'single', scope: 'root', inject: face },
      'settings.remoteConnection.extensions': { kind: 'list', scope: 'root', inject: face },
    },
  }, RemoteConnectionSettings))
  ctx.slots.inject('settings.remoteConnection.content', () => ctx.slots.register({
    name: 'settings.remoteConnection.content', locale: 'remoteConnection',
  }, RemoteConnectionSection))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'remote-connection-copy', locale: 'remoteConnection', inject: () => linkFace,
  }, LoginLinkToast))

  const read = ctx.remoteAccess.source('global', '', 'remoteConnection/pairingRequests')
  const write = ctx.remoteAccess.source('global', '', 'remoteConnection/decidePairing')
  ctx.effect(() => {
    let active: (() => void) | undefined
    const update = (): void => {
      const allowed = read.getSnapshot() && write.getSnapshot()
      if (allowed === (active !== undefined)) return
      if (!allowed) { active?.(); active = undefined; return }
      approval.activate()
      const release = ctx.resources.register(pairing.provider)
      const overlay = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'remote-connection-pairing-notice', locale: 'remoteConnection', inject: () => approvalFace,
      }, PairingToast))
      active = () => { approval.dispose(); release(); overlay() }
    }
    const offRead = read.subscribe(update)
    const offWrite = write.subscribe(update)
    update()
    return () => { offRead(); offWrite(); active?.() }
  }, 'remote-connection: owner pairing access')
  void controller.load()
}

/**
 * Mount only this package's generated methods and release its UI before namespace withdrawal completes.
 * @param ctx - Client context carrying Remote transport, owner access, locale, slots, and resources.
 * @param contribution - actual generated Remote definitions for this Host package.
 * @returns disposer joining active UI and Remote calls.
 */
export async function mountRemoteConnection(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(contribution)
  if ('dshDesktop' in globalThis) return unmount
  ctx.effect(() => ctx.locale.register('remoteConnection', { en, zh, ja, es, fr, de, ru, pt }), 'remote-connection: dictionaries')
  const ui = ctx.inject(['remote.remoteConnection'], registerUi)
  try { await ui } catch (error) { await unmount(); await ui.dispose(); throw error }
  return async () => { await Promise.all([ui.dispose(), unmount()]) }
}
