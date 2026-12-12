/** Real generated Gateway, Client models, Sidebar, slots and Renderer over an isolated Host. */
import { copyFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Typert from '@deepseek-ai/dsh-typert-registry'
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client'
import * as TerminalClient from '@deepseek-ai/dsh-api-terminal-controller/client'
import * as SessionClient from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { installConnection, type ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as Resources from '@deepseek-ai/dsh-client-resources/client'
import * as FileUpload from '@deepseek-ai/dsh-client-file-upload/client'
import Shortcuts from '@deepseek-ai/dsh-client-shortcuts/client'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import * as UiSession from '@deepseek-ai/dsh-client-ui-session/client'
import * as Sidebar from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import * as Layout from '@deepseek-ai/dsh-client-ui-layout/client'
import * as Preferences from '@deepseek-ai/dsh-client-ui-settings/client'
import * as Theme from '@deepseek-ai/dsh-client-ui-theme/client'
import * as Access from '@deepseek-ai/dsh-api-remote-access/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { act, waitFor, within } from '@testing-library/react'
import { expect, onTestFinished } from 'vitest'
import * as TerminalUi from '../src/client/index.ts'
import { bootTerminalHost } from './agent-terminal-host.ts'

function HeaderFrame({ SessionProvider, renderSlot, showHeader }: PropsRenderSlots<'conversation.session.header.actions'> & { showHeader: boolean }) {
  return <main aria-label="Terminal conversation fixture"><h1>Terminal conversation</h1>
    <SessionProvider>{showHeader ? renderSlot('conversation.session.header.actions', {}) : null}</SessionProvider>
  </main>
}

const frame = (showHeader: boolean) => ({ inject: ['slots'], apply(ctx: Context) {
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  ctx.slots.installLocale(locale)
  locale.setLocale('en')
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'conversation', inject: () => ({ showHeader }),
    children: { 'conversation.session.header.actions': { kind: 'list', scope: 'session' } },
  }, HeaderFrame))
} })

/** Boot one or more independent browser windows over the same genuine Host. */
export async function terminalFixture() {
  const host = await bootTerminalHost()
  const windows: { dispose(): Promise<void> }[] = []
  onTestFinished(async () => {
    try { for (const window of windows.reverse()) await window.dispose() } finally {
      try { await host.dispose() } finally { localStorage.clear() }
    }
  })
  const openWindow = async (options: { mount?: boolean; header?: boolean } = {}) => {
    const ctx = new Context()
    let reference: SessionReference | undefined
    let unmount: (() => void) | undefined
    let disposed = false
    const container = document.createElement('div')
    document.body.append(container)
    const peer = host.ctx.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' })
    const route = host.ctx.connection.createSharedFetchHandler('/api')
    const requests: { endpoint: string; payload: unknown; signal: AbortSignal }[] = []
    const hostList = await host.ctx.sessionController.list({}, AbortSignal.timeout(10_000))
    expect(hostList.items.map(item => item.sessionId)).toContain(host.agent.id)
    const carrier = { apply(scope: Context) {
      installConnection(scope, { interactions: 'answer', transport: { ownsHost: true, rpc: createWebConnectionRpc(
        (input, init) => route.fetch(new Request(new URL(String(input), 'http://terminal-fixture.invalid/'), init), peer),
        async function* (endpoint, payload, signal, uplink) {
          requests.push({ endpoint, payload, signal })
          yield* await host.ctx.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty(), peer, signal)
        },
      ) } })
    } }
    const remote = { inject: ['remote'], async apply(scope: Context) {
      for (const module of [
        await import('@deepseek-ai/dsh-api-terminal-controller/remote'),
        await import('@deepseek-ai/dsh-api-session-controller/remote'),
        await import('@deepseek-ai/dsh-api-settings-controller/remote'),
        await import('@deepseek-ai/dsh-client-file-upload/remote'),
        await import('@deepseek-ai/dsh-commands/remote'),
        await import('@deepseek-ai/dsh-subagent/remote'),
      ]) await scope.remote.$mount(module.default)
    } }
    const dir = join(host.root, `window-${windows.length}`)
    await mkdir(dir)
    const config = join(dir, 'cordis.yml')
    await copyFile(resolve(import.meta.dirname, 'fixtures/agent-terminal/cordis.yml'), config)
    const dispose = async () => {
      if (disposed) return
      disposed = true
      try { await act(async () => { unmount?.(); reference?.release(); await ctx.fiber.dispose() }) } finally {
        container.remove()
        await peer.dispose()
      }
    }
    windows.push({ dispose })
    await ctx.plugin(Loader)
    Object.assign(ctx.loader.builtins, { include: Include, terminalUi: TerminalUi, terminalClient: TerminalClient,
      sessionClient: SessionClient, frame: frame(options.header !== false), renderer: Renderer, uiSession: UiSession,
      sidebar: Sidebar, layout: Layout,
      preferences: Preferences, theme: Theme, access: Access, resources: Resources, fileUpload: FileUpload,
      shortcuts: Shortcuts, gateway: Gateway, carrier, remote, typert: Typert })
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
    await ctx.loader.await()
    expect([...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined)
      .map(entry => entry.options.id)).toEqual([])
    await waitFor(() => { expect(ctx.sessions.list.getSnapshot().byId[host.agent.id]).toBeDefined() })
    await ctx.configForms.describe().ensure()
    const select = async (sessionId: SessionId) => {
      const next = ctx.sessions.retain(sessionId, { source: 'mainView', facets: { conversation: true }, signal: AbortSignal.timeout(15_000) })
      await next.ready
      await act(async () => { reference?.release(); reference = next })
    }
    await select(host.agent.id)
    const mount = async () => { await act(async () => { unmount = ctx.uiRenderer.mount(container) }) }
    if (options.mount !== false) await mount()
    const entry = (id: string): Fiber => {
      const item = [...ctx.loader.entries()].find(value => value.options.id === id)
      if (item?.fiber === undefined) throw new Error('Inactive Client Loader row: ' + id)
      return item.fiber
    }
    return { ctx, container, view: within(container), requests, select, mount, entry, dispose,
      connection: ctx.get('connection') as ConnectionHandle,
      tabs: (sessionId: SessionId = host.agent.id) => ctx.sidebarRight.tabsIn(sessionId).filter(tab => tab.kind === 'terminal'),
    }
  }
  return { host, openWindow }
}

async function* empty(): AsyncIterable<never> {}
