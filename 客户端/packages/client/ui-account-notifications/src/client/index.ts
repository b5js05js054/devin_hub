/** Authenticated account notification consumer; optional API absence never creates credentials or relay accounts. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-api-account-controller/remote'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type { AccountClientMetadata, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountNotificationsConfig, NotificationOwner, NotificationState } from '../types.ts'
import { NotificationController } from './controller.ts'
import { Notifications, type NotificationInjected } from './Notifications.tsx'
import { en, zh } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { accountNotifications: keyof typeof en }
  interface SlotMap { 'settings.launcher.notifications': { kind: 'list'; scope: 'root'; owner: NotificationOwner } }
}
/** Services required by presentation; the generated account namespace is optional. */
export const inject = ['slots', 'locale']
/** @param ctx - browser owner. @param config - Host-synced initial polling delay; server batches own subsequent delays. */
export function apply(ctx: Context, config: SyncedConfig<AccountNotificationsConfig>): void {
  ctx.effect(() => ctx.locale.register('accountNotifications', { en, zh }))
  const unavailable: NotificationState = { status: 'unavailable', notices: [] }
  const controller = createSnapshotStore<NotificationController | undefined>(undefined)
  const notifications = {
    getSnapshot: (): NotificationState => controller.getSnapshot()?.source.getSnapshot() ?? unavailable,
    subscribe: (listener: () => void): (() => void) => {
      let release = controller.getSnapshot()?.source.subscribe(listener)
      const stop = controller.subscribe(() => {
        release?.()
        release = controller.getSnapshot()?.source.subscribe(listener)
        listener()
      })
      return () => { stop(); release?.() }
    },
  }
  ctx.inject(['remote', 'remote.account'], (scope) => {
    const client = (locale: string): AccountClientMetadata => {
      const version = process.env.DSH_CLIENT_VERSION
      if (version === undefined || version === '') throw new Error('account-notifications: this client build carries no DSH_CLIENT_VERSION')
      return { version, locale, timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 }
    }
    const reader = new NotificationController({
      // Same public default as the Host schema when this activation has no synced field.
      pollIntervalMs: () => config.notificationPollIntervalMs.get() ?? 600_000,
      read: async (locale) => {
        const result = await scope.remote.account.getNotifications(client(locale))
        if (!result.ok) throw result.error
        return result.value
      },
      content: async (id, locale) => {
        const result = await scope.remote.account.getNotificationContent(id, client(locale))
        if (!result.ok) throw result.error
        return result.value
      },
      report: async (id, event) => {
        const result = await scope.remote.account.reportNotificationEvent(id, event, client(ctx.locale.getLocale().active))
        if (!result.ok) throw result.error
        return result.value
      },
    })
    const stream = scope.remote.$stream<AccountView>({
      name: 'account-notifications', open: signal => scope.remote.account.watch(signal),
      ended: () => new Error('account notification state stream ended'), carrierFailed: () => { reader.end() },
    })
    scope.effect(() => {
      controller.set(reader)
      return async () => { reader.end(); controller.set(undefined); await stream.dispose() }
    })
    scope.on('locale/change', ({ active }) => { void reader.setLocale(active) })
    void (async () => {
      for await (const frame of stream) {
        if (frame.value.status === 'credential-stored') void reader.begin(ctx.locale.getLocale().active)
        else reader.end()
        frame.accept()
      }
    })().catch(() => { reader.end() })
  })
  ctx.slots.inject('settings.launcher.notifications', () => ctx.slots.register({
    name: 'settings.launcher.notifications', id: 'account-notifications', locale: 'accountNotifications',
    inject: (): NotificationInjected => ({ hooks: { notifications },
      retry: () => { void controller.getSnapshot()?.refresh() },
      shown: id => { controller.getSnapshot()?.shown(id) },
      ctaClicked: id => { controller.getSnapshot()?.ctaClicked(id) },
      dismiss: id => { controller.getSnapshot()?.dismiss(id) },
    }),
  }, Notifications))
}
