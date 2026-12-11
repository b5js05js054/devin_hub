// @vitest-environment jsdom
/** Same-page controls and Remote requests through the Loader, real Session model and renderer. */
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, vi } from 'vitest'
import { ClientRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import { createClientTest } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/vitest.ts'
import type { AgentBrowserStatus } from '@deepseek-ai/dsh-browser-use'
import type { SessionFollowRequest } from '@deepseek-ai/dsh-api-session-controller/types'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { DesktopBrowserBridge, DesktopBrowserLeaseId } from '../src/types.ts'
import { ElectronWebviewPresentation } from '../src/client/electron/ElectronWebviewPresentation.ts'
import * as browserPlugin from '../src/client/index.ts'

const SELF = '@deepseek-ai/dsh-client-ui-sidebar-browser'
const SESSION = 'browser-owner' as SessionId
const OTHER = 'browser-other' as SessionId
const root = resolve(import.meta.dirname, '../../../..')
const rows = globSync('packages/*/*/package.json', { cwd: root }).flatMap(path => {
  const manifest = JSON.parse(readFileSync(resolve(root, path), 'utf8')) as {
    name: string; dsh?: { client?: { platform: string; inject?: string[]; immediately?: boolean } };
  }
  const client = manifest.dsh?.client
  return client?.platform === 'web' ? [{ name: manifest.name, inject: client.inject ?? [], immediately: client.immediately === true }] : []
})
const roster = ClientRoster.of(rows).closure([SELF, '@deepseek-ai/dsh-client-ui-workspace'])
const test = createClientTest({ roster, provide: { [SELF]: browserPlugin } }, { mount: true })

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

function desktop() {
  let sequence = 0
  const grants = new Map<SessionId, AgentBrowserStatus>()
  const listeners = new Map<DesktopBrowserLeaseId, (status: AgentBrowserStatus) => void>()
  const publish = (status: AgentBrowserStatus) => { grants.set(status.sessionId, status); listeners.get(status.lease)?.(status); return status }
  const bridge = {
    acquire: vi.fn<DesktopBrowserBridge['acquire']>(async () => ({ lease: `composed-lease-${++sequence}` as DesktopBrowserLeaseId, partition: 'composed' })),
    release: vi.fn<DesktopBrowserBridge['release']>(async lease => {
      for (const grant of grants.values()) if (grant.lease === lease) publish({ ...grant, state: 'stopped' })
    }),
    onOpenRequested: () => () => {},
    authorize: vi.fn<NonNullable<DesktopBrowserBridge['authorize']>>(async (lease, sessionId) => publish({ lease, sessionId, state: 'active' })),
    stop: vi.fn<NonNullable<DesktopBrowserBridge['stop']>>(async lease => {
      const grant = [...grants.values()].find(value => value.lease === lease)
      if (grant === undefined) throw new Error('missing grant')
      return publish({ ...grant, state: 'stopped' })
    }),
    agentStatus: async (lease: DesktopBrowserLeaseId) => [...grants.values()].find(value => value.lease === lease),
    onAgentStatus: (lease: DesktopBrowserLeaseId, listener: (status: AgentBrowserStatus) => void) => {
      listeners.set(lease, listener)
      return () => { listeners.delete(lease) }
    },
    runAgent: vi.fn<NonNullable<DesktopBrowserBridge['runAgent']>>(async (sessionId, _requestId, commands) => {
      const grant = grants.get(sessionId)
      if (grant === undefined) return { kind: 'unbound' }
      return { kind: 'handled', output: { results: [{ command: [...commands[0]!], success: grant.state === 'active',
        ...(grant.state === 'active' ? { result: { title: 'The selected guest' } } : { error: 'Stopped; explicitly Allow again.' }),
      }], skipped: 0, files: [] } }
    }),
    cancelAgent: vi.fn<NonNullable<DesktopBrowserBridge['cancelAgent']>>(async () => {}),
  } satisfies DesktopBrowserBridge
  vi.stubGlobal('dshDesktop', { protocolVersion: 1, browser: bridge })
  const createElement = ElectronWebviewPresentation.prototype.createElement
  vi.spyOn(ElectronWebviewPresentation.prototype, 'createElement').mockImplementation(function (this: ElectronWebviewPresentation, reservation) {
    const element = createElement.call(this, reservation)
    let url = 'about:blank'
    return Object.assign(element, {
      loadURL: async (value: string) => { url = value }, getURL: () => url, getTitle: () => 'The selected guest',
      isLoading: () => false, canGoBack: () => false, canGoForward: () => false, clearHistory: () => {},
      goBack: () => {}, goForward: () => {}, reload: () => {},
    })
  })
  return bridge
}

test('authorizes only the rendered Session and handles stopped requests without external fallback', async ({ start, mock }) => {
  const bridge = desktop()
  mock.load({ unary: {
    'session/list': { ok: true, value: { items: [SESSION, OTHER].map(sessionId => ({ sessionId, updatedAt: 1, running: false, blank: false, agentAvailable: true })) } },
    'session/get': { ok: true, value: undefined },
    '$events/result': { ok: true, value: undefined },
  }, stream: {
    'session/follow': ([raw], stream) => {
      const request = raw as SessionFollowRequest
      const id = request.address.kind === 'session' ? request.address.sessionId : request.address.childSessionId
      stream.push({ type: 'snapshot', header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false },
        cursor: -1, records: [], hasMore: false, projections: { asOfSeq: -1, values: {} }, assistantStream: { revision: 0 } })
    },
  } })
  const client = await start()
  await waitFor(() => expect(client.ctx.sessions.list.getSnapshot().byId[SESSION]).toBeDefined())
  await act(async () => { client.ctx.uiWorkspace.openSession(SESSION) })
  await waitFor(() => expect(client.ctx.sidebarRight.mounted.getSnapshot()).toBe(SESSION))
  await act(async () => { client.ctx.sidebarRight.openTab('browser', { params: { url: 'https://example.test/' } }) })
  await waitFor(() => expect(document.querySelector('[data-sidebar-browser-frame=webview]')).not.toBeNull())
  await act(async () => { document.querySelector('[data-sidebar-browser-frame=webview]')!.dispatchEvent(new Event('dom-ready')) })
  const request = async (eventId: string, agentId = SESSION, claimed = agentId) => {
    await act(async () => {
      mock.streams.push('$events', { type: 'waterfall', event: 'browser/request', eventId, agentId,
        request: { sessionId: claimed, commands: [['get', 'title']] } })
      await mock.streams.drained('$events')
    })
    await waitFor(() => expect(mock.log.requests('$events/result')).toEqual(expect.arrayContaining([expect.objectContaining({ eventId })])))
    return mock.log.requests('$events/result').find(value => (value as { eventId: string }).eventId === eventId)
  }
  expect(await request('never-allowed', OTHER)).toMatchObject({ outcome: { kind: 'next' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Allow Agent to control this page' })) })
  expect(bridge.authorize).toHaveBeenCalledExactlyOnceWith('composed-lease-1', SESSION)
  expect(screen.getByText('Bound Session: browser-owner')).toBeDefined()
  expect(await request('allowed')).toMatchObject({ outcome: { kind: 'result', value: { kind: 'handled', output: { results: [{ success: true, result: { title: 'The selected guest' } }] } } } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop Agent control' })) })
  expect(screen.getByText('Agent control stopped; Allow can resume it')).toBeDefined()
  expect(await request('stopped')).toMatchObject({ outcome: { kind: 'result', value: { kind: 'handled', output: { results: [{ success: false }] } } } })
  const calls = bridge.runAgent.mock.calls.length
  expect(await request('wrong-session', OTHER, SESSION)).toMatchObject({ outcome: { kind: 'result', value: { kind: 'handled', output: { results: [{ success: false }] } } } })
  expect(bridge.runAgent).toHaveBeenCalledTimes(calls)
  expect(bridge.authorize).toHaveBeenCalledOnce()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Allow Agent to control this page' })) })
  expect(await request('allowed-again')).toMatchObject({ outcome: { kind: 'result', value: { kind: 'handled', output: { results: [{ success: true }] } } } })
  await client.unload(SELF)
  expect(await request('after-unload')).toMatchObject({ outcome: { kind: 'next' } })
  expect(bridge.release).toHaveBeenCalledWith('composed-lease-1')
  await act(async () => { await client.unload('@deepseek-ai/dsh-client-ui-conversation') })
}, 60_000)
