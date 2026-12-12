/** Production AccountMenu registration over real account, settings, theme, and Gateway services. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { act, within } from '@testing-library/react'
import { onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import SettingsController from '@deepseek-ai/dsh-api-settings-controller'
import { TYPERT as SETTINGS_TYPERT } from '@deepseek-ai/dsh-api-settings-controller/typert'
import { TYPERT as ACCOUNT_TYPERT } from '@deepseek-ai/dsh-api-account-controller/typert'
import accountRemote from '@deepseek-ai/dsh-api-account-controller/remote'
import settingsRemote from '@deepseek-ai/dsh-api-settings-controller/remote'
import sessionRemote from '@deepseek-ai/dsh-api-session-controller/remote'
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client'
import * as RemoteEvents from '@deepseek-ai/dsh-api-remotes'
import { ClientAccessState } from '@deepseek-ai/dsh-api-remote-access/src/client/state.ts'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SyncedConfigEntry } from '@deepseek-ai/dsh-client-modules/src/client/synced-config.ts'
import { TestSessions } from '@deepseek-ai/dsh-client-test-runtime'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import * as UiSession from '@deepseek-ai/dsh-client-ui-session/client'
import * as UiSettings from '@deepseek-ai/dsh-client-ui-settings/client'
import * as Theme from '@deepseek-ai/dsh-client-ui-theme/client'
import * as HostTheme from '@deepseek-ai/dsh-client-ui-theme'
import * as Notifications from '@deepseek-ai/dsh-client-ui-account-notifications/client'
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { bootNotificationsHost } from '../../../api/account-controller/tests/notifications-fixture.ts'
import * as Account from '../src/client/index.ts'

interface ShellInjected { readonly openSection: (id: string) => void }
function Shell({ renderSlot, openSection }: PropsRenderSlots<'settings.launcher'> & InjectFace<ShellInjected>) {
  return <main>{renderSlot('settings.launcher', { wide: true, settingsOpen: false, openSection,
    openSettings: () => { openSection('general') }, openOnboarding: () => { throw new Error('No onboarding requested') } })}</main>
}

/** Boot the production account parent, not a fixture-owned notifications declaration. */
export async function notificationParent() {
  const account = await bootNotificationsHost()
  const envelope = (value: object) => ({ code: 0, data: { biz_code: 0, biz_data: value } })
  account.setPlatformResponse('/auth-api/v0/users/current', envelope({ id: 'fixture-account', email: 'f***@example.invalid',
    id_profile: { name: 'Fixture', picture: null } }))
  account.setPlatformResponse('/api/v0/users/get_user_summary', envelope({ normal_wallets: [], bonus_wallets: [] }))
  account.setPlatformResponse('/api/v0/users/get_unnotified_bonuses', envelope([]))
  const directory = await mkdtemp(join(tmpdir(), 'notification-parent-'))
  let client: Context | undefined
  let unmount: (() => void) | undefined
  const container = document.createElement('div')
  document.body.append(container)
  onTestFinished(async () => {
    try { await act(async () => { unmount?.(); await client?.fiber.dispose() }) } finally {
      container.remove()
      await rm(directory, { recursive: true, force: true })
    }
  })
  const profileDir = join(directory, 'profile')
  initProfile(profileDir, [])
  const profile: ProfileContext = { name: 'notification-parent', home: directory, dir: profileDir, cwd: directory,
    patchPath: join(profileDir, 'cordis.patch.yml'), installAnchor: join(profileDir, 'package.json'),
    startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  account.host.provide('profileContext', profile)
  Object.assign(account.host.loader.builtins, { configEditor: ConfigEditor, settings: Settings,
    settingsController: SettingsController, theme: HostTheme, remoteEvents: RemoteEvents })
  const rows = [{ name: 'cordis:configEditor', id: 'config-editor' }, { name: 'cordis:settings', id: 'settings' },
    { name: 'cordis:settingsController', id: 'settings-controller' }, { name: 'cordis:theme', id: 'ui-theme' },
    { name: 'cordis:remoteEvents', id: 'remote-events' }]
  await writeFile(profile.patchPath, JSON.stringify([{ insert: rows }]))
  const hostFile = join(profileDir, 'cordis.yml')
  await writeFile(hostFile, JSON.stringify(rows))
  await account.host.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(hostFile).href } })
  await account.host.loader.await()
  account.host.typert.register(ACCOUNT_TYPERT)
  account.host.typert.register(SETTINGS_TYPERT)
  const opened: string[] = []
  const shared = account.host.connection.createSharedFetchHandler('/api')
  const file = join(directory, 'client.cordis.yml')
  await writeFile(file, JSON.stringify([
    { name: 'cordis:notifications', id: 'notifications' }, { name: 'cordis:account', id: 'account-parent' },
    { name: 'cordis:theme' }, { name: 'cordis:settings' }, { name: 'cordis:shell' }, { name: 'cordis:session' },
    { name: 'cordis:renderer' }, { name: 'cordis:api' }, { name: 'cordis:gateway' },
    { name: 'cordis:carrier' }, { name: 'cordis:typert' },
  ]))
  const ctx = await boot('notification-parent-client', file, [], (ctx) => {
    client = ctx
    const synced = new SyncedConfigEntry({ notificationPollIntervalMs: 600_000 })
    ctx.on('internal/config', function (_raw, next) {
      const resolved: unknown = next()
      if (this.entry?.options.name !== 'cordis:notifications') return resolved
      const value = synced.activate()
      this.ctx.effect(() => () => { synced.release(value) })
      return value
    }, { prepend: true })
    Object.assign(ctx.loader.builtins, { account: Account, notifications: Notifications, theme: Theme, settings: UiSettings,
      renderer: Renderer, session: UiSession, gateway: Gateway, typert: Typert,
      api: { inject: ['remote'], async apply(ctx: Context) {
        await ctx.remote.$mount(accountRemote)
        await ctx.remote.$mount(settingsRemote)
        await ctx.remote.$mount(sessionRemote)
      } },
      carrier: { apply(ctx: Context) {
        installConnection(ctx, { interactions: 'answer', transport: { rpc: createWebConnectionRpc((input, init) =>
          shared.fetch(new Request(new URL(String(input), 'http://host.invalid/'), init), account.ownerPeer),
        async function* (endpoint, payload, signal, uplink) {
          yield* await account.host.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty(), account.ownerPeer, signal)
        }) } })
        const access = new ClientAccessState({ type: 'baseline', owner: true })
        ctx.provide('remoteAccess', { source: (kind: string, id: string, action: string) =>
          kind === 'global' ? access.global(action) : access.resource(kind, id, action) })
        ctx.provide('sessions', new TestSessions(async work => { await act(async () => { await work() }) }, ctx))
      } },
      shell: { inject: ['slots'], apply(ctx: Context) {
        const locale = new LocaleRuntime(ctx)
        locale.setLocale('en')
        ctx.provide('locale', locale)
        ctx.slots.installLocale(locale)
        ctx.slots.register({ name: 'root', children: { 'settings.launcher': { kind: 'single', scope: 'root' } },
          inject: (): ShellInjected => ({ openSection: id => { opened.push(id) } }),
        }, Shell)
      } },
    })
  })
  await act(async () => { unmount = ctx.uiRenderer.mount(container) })
  const accountEntry = () => {
    const row = [...ctx.loader.entries()].find(value => value.options.id === 'account-parent')
    if (row?.fiber === undefined) throw new Error('Production account parent is inactive')
    return row.fiber
  }
  return { ...account, ctx, container, view: within(container), opened, accountEntry }
}

async function* empty(): AsyncIterable<never> {}
