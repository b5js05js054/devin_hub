/** Actual settings Host, generated Gateway, Client Loader, slots, locale and Renderer. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { useState } from 'react'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import SettingsController from '@deepseek-ai/dsh-api-settings-controller'
import HostGateway from '@deepseek-ai/dsh-api-gateway'
import * as ClientGateway from '@deepseek-ai/dsh-api-gateway/client'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Typert from '@deepseek-ai/dsh-typert-registry'
import * as HostConnection from '@deepseek-ai/dsh-client-connection'
import * as HostRemotes from '@deepseek-ai/dsh-api-remotes'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createInProcessModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import { graphFromRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import * as Resources from '@deepseek-ai/dsh-client-resources/client'
import Shortcuts from '@deepseek-ai/dsh-client-shortcuts/client'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import * as HostPreferences from '@deepseek-ai/dsh-client-ui-settings'
import * as ClientPreferences from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PropsRenderSlots, StandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots'
import { act, within } from '@testing-library/react'
import { onTestFinished } from 'vitest'
import * as General from '../src/client/index.ts'

function SettingsFrame({ renderSlot }: PropsRenderSlots<'settings.section' | 'shell.overlay'>) {
  const [visible, setVisible] = useState(true)
  return <main aria-label="Settings fixture">
    <button type="button" onClick={() => { setVisible(value => !value) }}>Toggle settings</button>
    {visible ? renderSlot('settings.section', { close: () => { setVisible(false) } }, { only: 'general' }) : null}
    {renderSlot('shell.overlay', {})}
  </main>
}

const frame = {
  inject: ['slots'],
  apply(ctx: Context) {
    const absent: StandardSourceBinding = { key: undefined, hooks: {}, keyedHooks: {}, props: {} }
    const current = { getSnapshot: () => absent, subscribe: () => () => {} }
    ctx.slots.installScope('session', { current, bindingSource: () => current })
    const locale = new LocaleRuntime(ctx)
    ctx.provide('locale', locale)
    ctx.slots.installLocale(locale)
    locale.setLocale('en')
    ctx.slots.register({ name: 'root', children: {
      'settings.section': { kind: 'list', scope: 'root' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    } }, SettingsFrame)
  },
}

/** Boot the owned settings package without replacing any settings business service. */
export async function bootDesktopChannels() {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-channel-ui-'))
  const ctx = new Context()
  let host: Context | undefined
  let unmount: (() => void) | undefined
  const container = document.createElement('div')
  document.body.append(container)
  onTestFinished(async () => {
    try {
      await act(async () => { unmount?.(); await ctx.fiber.dispose() })
    } finally {
      try { await host?.fiber.dispose() } finally {
        container.remove()
        // Only remove the private directory acquired by this test's mkdtemp call.
        await rm(directory, { recursive: true, force: true })
      }
    }
  })

  const dir = join(directory, 'profile')
  await mkdir(dir)
  initProfile(dir, [])
  await writeFile(join(directory, 'package.json'), '{"name":"channel-ui-test-installation"}\n')
  const rows = [
    { name: 'cordis:editor', id: 'editor' },
    { name: 'cordis:settings', id: 'settings' },
    { name: 'cordis:preferences', id: 'ui-settings', config: { enabled: false } },
    { name: 'cordis:settings-controller', id: 'settings-controller' },
    { name: 'cordis:gateway', id: 'gateway' },
    { name: 'cordis:access', id: 'access' },
    { name: 'cordis:typert', id: 'typert' },
    { name: 'cordis:connection', id: 'connection', config: { authentication: 'external' } },
    { name: 'cordis:remotes', id: 'remotes' },
  ]
  await writeFile(join(dir, 'cordis.patch.yml'), JSON.stringify([{ insert: rows }]))
  await writeFile(join(dir, 'cordis.yml'), '[]\n')
  const profile: ProfileContext = { name: 'channel-ui', startedBundles: [], dir,
    patchPath: join(dir, 'cordis.patch.yml'), installAnchor: join(directory, 'package.json'),
    cwd: directory, home: directory, overlays: [], telemetryDisabledEnv: undefined }
  host = await boot('channel-ui', join(dir, 'cordis.yml'), readProfilePatches('channel-ui', profile), (scope) => {
    host = scope
    scope.provide('profileContext', profile)
    Object.assign(scope.loader.builtins, { editor: ConfigEditor, settings: Settings, preferences: HostPreferences,
      'settings-controller': SettingsController, gateway: HostGateway, access: RemoteAccess,
      typert: Typert, connection: HostConnection, remotes: HostRemotes })
  })
  const hostContext = host
  const definitions = await import('@deepseek-ai/dsh-api-settings-controller/typert')
  host.typert.register(definitions.TYPERT)
  const peer = host.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' })
  const route = host.connection.createSharedFetchHandler('/api')
  const carrier = {
    apply(scope: Context) {
      installConnection(scope, { interactions: 'answer', transport: { ownsHost: true, rpc: createWebConnectionRpc(
        (input, init) => route.fetch(new Request(new URL(String(input), 'http://channel-ui.invalid/'), init), peer),
        (endpoint, payload, signal, uplink) =>
          hostContext.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty(), peer, signal),
      ) } })
    },
  }
  const remote = {
    inject: ['remote'],
    async apply(scope: Context) {
      const contribution = await import('@deepseek-ai/dsh-api-settings-controller/remote')
      return await scope.remote.$mount(contribution.default)
    },
  }
  const modules = createInProcessModules(graphFromRoster([
    { name: '@deepseek-ai/dsh-client-modules', inject: [], immediately: true },
  ]), new Map())
  const moduleFace = { apply(scope: Context) { scope.provide('modules', modules) } }
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, general: General, preferences: ClientPreferences,
    frame, renderer: Renderer, resources: Resources, shortcuts: Shortcuts, typert: Typert,
    gateway: ClientGateway, carrier, remote, modules: moduleFace })
  const config = join(directory, 'client.cordis.yml')
  await writeFile(config, JSON.stringify(['general', 'preferences', 'resources', 'shortcuts', 'frame',
    'renderer', 'remote', 'gateway', 'carrier', 'typert', 'modules'].map(id => ({ name: `cordis:${id}`, id }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  await ctx.configForms.describe().ensure()
  await act(async () => { unmount = ctx.uiRenderer.mount(container) })
  const entry = [...ctx.loader.entries()].find(row => row.options.id === 'general')
  if (entry?.fiber === undefined) throw new Error('General settings did not activate through the Loader')
  return { ctx, host, container, view: within(container), entry }
}

async function* empty(): AsyncIterable<never> {}
