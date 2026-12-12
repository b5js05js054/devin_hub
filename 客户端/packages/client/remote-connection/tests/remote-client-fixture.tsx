/** Client Loader composition over the checked Host transport and generated Remote definitions. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { useState } from 'react'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import type { RpcFetch } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import Typert from '@deepseek-ai/dsh-typert-registry'
import * as ClientGateway from '@deepseek-ai/dsh-api-gateway/client'
import { ClientAccessState } from '@deepseek-ai/dsh-api-remote-access/src/client/state.ts'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as Resources from '@deepseek-ai/dsh-client-resources/client'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRenderSlots, StandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { act, within } from '@testing-library/react'
import { onTestFinished } from 'vitest'
import { bootRemoteHost } from '../lib/test-host/index.js'
import type { RemoteHostOptions } from '../lib/test-host/types.js'
import * as RemoteConnection from '../src/client/index.ts'

function SettingsFrame({ renderSlot }: PropsRenderSlots<'settings.section' | 'shell.overlay'>) {
  const [visible, setVisible] = useState(true)
  return <main aria-label="Settings fixture">
    <button onClick={() => { setVisible(value => !value) }}>Toggle settings</button>
    {visible ? renderSlot('settings.section', { close: () => { setVisible(false) } }) : null}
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

/** Boot isolated Host and Client entries and release their resources after the current test. */
export async function bootRemoteClient(options: RemoteHostOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'remote-connection-client-'))
  const ctx = new Context()
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  const hostActivation = bootRemoteHost(directory, options)
  onTestFinished(async () => {
    try {
      await act(async () => { unmount?.(); await ctx.fiber.dispose() })
    } finally {
      try {
        await hostActivation.then(value => value.dispose(), (_error: unknown) => {
          // The factory already disposes a failed activation; teardown still owns the directory.
        })
      } finally {
        container.remove()
        // Only this test's mkdtemp acquisition is removed.
        await rm(directory, { recursive: true, force: true })
      }
    }
  })
  const host = await hostActivation
  const endpoints: string[] = []
  let transport: RpcFetch = (input, init) => host.fetch(input, init)
  const access = new ClientAccessState({ type: 'baseline', owner: true })
  const carrier = {
    apply(scope: Context) {
      installConnection(scope, { interactions: 'none', transport: { rpc: createWebConnectionRpc((input, init) => {
        endpoints.push(new URL(String(input), 'http://remote.invalid/').pathname)
        return transport(input, init)
      }, (endpoint, payload, signal, uplink) => host.openStream(endpoint, payload, signal, uplink)) } })
      scope.provide('remoteAccess', { source: (kind: string, id: string, action: string) =>
        kind === 'global' ? access.global(action) : access.resource(kind, id, action) })
    },
  }
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, renderer: Renderer, resources: Resources, typert: Typert,
    gateway: ClientGateway, carrier, 'settings-frame': frame, 'remote-client': RemoteConnection })
  const config = join(directory, 'client.cordis.yml')
  await writeFile(config, JSON.stringify([
    { name: 'cordis:remote-client', id: 'remote-client' },
    { name: 'cordis:resources' },
    { name: 'cordis:settings-frame', id: 'frame' },
    { name: 'cordis:renderer' },
    { name: 'cordis:gateway' },
    { name: 'cordis:carrier' },
    { name: 'cordis:typert' },
  ]))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  await act(async () => { unmount = ctx.uiRenderer.mount(container) })
  const entry = (id: string) => {
    const item = [...ctx.loader.entries()].find(row => row.options.id === id)
    if (item?.fiber === undefined) throw new Error(`Client Loader entry ${id} is inactive`)
    return item.fiber
  }
  return { ctx, host, access, container, view: within(container), entry,
    send: (path: string, body: string, type?: string) => host.send(path, body, type), endpoints,
    setTransport(next: RpcFetch) { transport = next },
  }
}
