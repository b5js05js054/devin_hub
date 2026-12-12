/** Actual account Gateway and generated Client Remote; only HTTP origins and the Session scope adapter are fixture-owned. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useState } from 'react'
import { act, within } from '@testing-library/react'
import { onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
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
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { TYPERT } from '@deepseek-ai/dsh-api-account-controller/typert'
import accountRemote from '@deepseek-ai/dsh-api-account-controller/remote'
import { bootNotificationsHost } from '../../../api/account-controller/tests/notifications-fixture.ts'
import * as Notifications from '../src/client/index.ts'

interface LauncherInjected { readonly openAccount: () => void }
function Launcher({ renderSlot, openAccount }: PropsRenderSlots<'settings.launcher.notifications'> & InjectFace<LauncherInjected>) {
  const [visible, setVisible] = useState(true)
  return <main>
    <button onClick={() => { setVisible(value => !value) }}>Toggle notifications</button>
    {renderSlot('settings.launcher.notifications', { visible, openAccount })}
  </main>
}

/** Boot real Host and Client account chains with an owner transport and no scripted Remote method. */
export async function platformClient() {
  const account = await bootNotificationsHost()
  account.host.typert.register(TYPERT)
  account.host.loader.builtins.remoteEvents = RemoteEvents
  await account.host.loader.create({ name: 'cordis:remoteEvents' })
  await account.host.loader.await()
  const directory = await mkdtemp(join(tmpdir(), 'notification-client-'))
  let owner: Context | undefined
  let unmount: (() => void) | undefined
  const container = document.createElement('div')
  document.body.append(container)
  onTestFinished(async () => {
    try { await act(async () => { unmount?.(); await owner?.fiber.dispose() }) } finally {
      container.remove()
      await rm(directory, { recursive: true, force: true })
    }
  })
  const shared = account.host.connection.createSharedFetchHandler('/api')
  let opens = 0
  const carrier = { apply(ctx: Context) {
    installConnection(ctx, { interactions: 'answer', transport: { rpc: createWebConnectionRpc((input, init) =>
      shared.fetch(new Request(new URL(String(input), 'http://host.invalid/'), init), account.ownerPeer),
    async function* (endpoint, payload, signal, uplink) {
      yield* await account.host.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty(), account.ownerPeer, signal)
    }) } })
    const access = new ClientAccessState({ type: 'baseline', owner: true })
    ctx.provide('remoteAccess', { source: (kind: string, id: string, action: string) =>
      kind === 'global' ? access.global(action) : access.resource(kind, id, action) })
    ctx.provide('sessions', new TestSessions(async work => { await act(async () => { await work() }) }, ctx))
  } }
  const file = join(directory, 'cordis.yml')
  await writeFile(file, JSON.stringify([
    { name: 'cordis:notifications', id: 'notifications' }, { name: 'cordis:launcher' }, { name: 'cordis:session' },
    { name: 'cordis:renderer' }, { name: 'cordis:accountApi' }, { name: 'cordis:gateway' },
    { name: 'cordis:carrier' }, { name: 'cordis:typert' },
  ]))
  const ctx = await boot('notification-client', file, [], (ctx) => {
    owner = ctx
    const synced = new SyncedConfigEntry({ notificationPollIntervalMs: 600_000 })
    ctx.on('internal/config', function (_raw, next) {
      const resolved: unknown = next()
      if (this.entry?.options.name !== 'cordis:notifications') return resolved
      const value = synced.activate()
      this.ctx.effect(() => () => { synced.release(value) })
      return value
    }, { prepend: true })
    Object.assign(ctx.loader.builtins, { notifications: Notifications, renderer: Renderer, session: UiSession,
      gateway: Gateway, carrier, typert: Typert,
      accountApi: { inject: ['remote'], async apply(ctx: Context) { return await ctx.remote.$mount(accountRemote) } },
      launcher: { inject: ['slots'], apply(ctx: Context) {
        const locale = new LocaleRuntime(ctx)
        locale.setLocale('en')
        ctx.provide('locale', locale)
        ctx.slots.installLocale(locale)
        ctx.slots.register({ name: 'root', children: { 'settings.launcher.notifications': { kind: 'list', scope: 'root' } },
          inject: (): LauncherInjected => ({ openAccount: () => { opens++ } }),
        }, Launcher)
      } },
    })
  })
  await act(async () => { unmount = ctx.uiRenderer.mount(container) })
  const entry = () => {
    const row = [...ctx.loader.entries()].find(value => value.options.id === 'notifications')
    if (row?.fiber === undefined) throw new Error('Notification Client Loader entry is inactive')
    return row.fiber
  }
  return { ...account, ctx, view: within(container), container, entry, opened: () => opens }
}

async function* empty(): AsyncIterable<never> {}
