// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentBrowserStatus } from '@deepseek-ai/dsh-browser-use'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DesktopBrowserBridge, DesktopBrowserLeaseId } from '../src/types.ts'
import { electronFixture } from './electron-harness.client.ts'

const fixtures: ReturnType<typeof electronFixture>[] = []
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map(h => h.dispose()))
  vi.restoreAllMocks()
})

function fixture() {
  const listeners = new Set<(status: AgentBrowserStatus) => void>()
  const agent = {
    authorize: vi.fn<NonNullable<DesktopBrowserBridge['authorize']>>(async (lease, sessionId) => ({ lease, sessionId, state: 'active' })),
    stop: vi.fn<NonNullable<DesktopBrowserBridge['stop']>>(async lease => ({ lease, sessionId: h.sessionId, state: 'stopped' })),
    runAgent: vi.fn<NonNullable<DesktopBrowserBridge['runAgent']>>(async () => ({ kind: 'unbound' })),
    cancelAgent: vi.fn<NonNullable<DesktopBrowserBridge['cancelAgent']>>(async () => {}),
    agentStatus: vi.fn<NonNullable<DesktopBrowserBridge['agentStatus']>>(async () => undefined),
    onAgentStatus: vi.fn<NonNullable<DesktopBrowserBridge['onAgentStatus']>>((_lease, listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
  }
  const h = electronFixture(undefined, agent)
  fixtures.push(h)
  const status = (state: AgentBrowserStatus['state']): AgentBrowserStatus => ({ lease: h.reservation.lease, sessionId: h.sessionId, state })
  const notify = (value: AgentBrowserStatus) => { for (const listener of listeners) listener(value) }
  const ready = async () => {
    h.mount()
    h.frame.loadUrl({ kind: 'https', url: 'https://example.test/', title: 'Example' })
    const guest = await h.guest()
    guest.emit('dom-ready')
    return guest
  }
  return { ...h, agent, listeners, status, notify, ready }
}

it('does not offer control until the full Desktop provider and guest are ready', async () => {
  const h = fixture()
  expect(h.frame.getSnapshot()).toMatchObject({ agentAvailable: true, agentReady: false, agentState: 'unbound' })
  await expect(h.frame.authorizeAgent!('other' as SessionId)).rejects.toThrow()
  await h.ready()
  expect(h.frame.getSnapshot().agentReady).toBe(true)
  await expect(h.frame.authorizeAgent!('other' as SessionId)).rejects.toThrow()
  expect(h.agent.authorize).not.toHaveBeenCalled()
  await expect(h.frame.authorizeAgent!(h.sessionId)).resolves.toEqual(h.status('active'))
  expect(h.frame.getSnapshot()).toMatchObject({ agentState: 'active', agentSessionId: h.sessionId })
})

it('does not advertise Agent control when Desktop cannot cancel command batches', () => {
  const h = fixture()
  const { cancelAgent: _cancelAgent, ...methods } = h.agent
  const incomplete = electronFixture(undefined, methods)
  fixtures.push(incomplete)
  expect(incomplete.frame.getSnapshot().agentAvailable).toBe(false)
})

it('keeps stopped state after guest destruction and never reauthorizes during recreation', async () => {
  const h = fixture()
  const guest = await h.ready()
  await h.frame.authorizeAgent!(h.sessionId)
  guest.emit('destroyed')
  expect(h.frame.getSnapshot()).toMatchObject({ agentState: 'stopped', agentSessionId: h.sessionId, agentReady: false })
  expect(h.listeners.size).toBe(0)
  h.frame.reload()
  const replacement = await h.guest()
  replacement.emit('dom-ready')
  expect(h.frame.getSnapshot()).toMatchObject({ agentState: 'stopped', agentReady: true })
  expect(h.agent.authorize).toHaveBeenCalledOnce()
  await h.frame.authorizeAgent!(h.sessionId)
  expect(h.agent.authorize).toHaveBeenCalledTimes(2)
})

it('ignores foreign notifications and does not let a stale status query overwrite Stop', async () => {
  const h = fixture()
  const baseline = Promise.withResolvers<AgentBrowserStatus | undefined>()
  h.agent.agentStatus.mockReturnValueOnce(baseline.promise)
  h.mount()
  h.frame.loadUrl({ kind: 'https', url: 'https://example.test/', title: 'Example' })
  await vi.waitFor(() => expect(h.agent.agentStatus).toHaveBeenCalledOnce())
  h.notify({ ...h.status('active'), sessionId: 'other' as SessionId })
  h.notify({ ...h.status('active'), lease: 'foreign' as DesktopBrowserLeaseId })
  expect(h.frame.getSnapshot().agentState).toBe('unbound')
  h.notify(h.status('stopped'))
  baseline.resolve(h.status('active'))
  const guest = await h.guest()
  guest.emit('dom-ready')
  expect(h.frame.getSnapshot()).toMatchObject({ agentState: 'stopped', agentSessionId: h.sessionId })
})

it('keeps a newer Stop notification when an earlier authorization reply arrives late', async () => {
  const h = fixture()
  await h.ready()
  const grant = Promise.withResolvers<AgentBrowserStatus>()
  h.agent.authorize.mockReturnValueOnce(grant.promise)
  const authorizing = h.frame.authorizeAgent!(h.sessionId)
  h.notify(h.status('stopped'))
  grant.resolve(h.status('active'))
  await expect(authorizing).rejects.toThrow()
  expect(h.frame.getSnapshot()).toMatchObject({ agentState: 'stopped', agentSessionId: h.sessionId })
})

it('does not publish a late authorization after its guest has been released', async () => {
  const h = fixture()
  const guest = await h.ready()
  const grant = Promise.withResolvers<AgentBrowserStatus>()
  h.agent.authorize.mockReturnValueOnce(grant.promise)
  const authorizing = h.frame.authorizeAgent!(h.sessionId)
  guest.emit('destroyed')
  grant.resolve(h.status('active'))
  await expect(authorizing).rejects.toThrow()
  expect(h.frame.getSnapshot().agentState).not.toBe('active')
})

it('does not attach a guest after disposal while the status query is pending', async () => {
  const h = fixture()
  const baseline = Promise.withResolvers<AgentBrowserStatus | undefined>()
  h.agent.agentStatus.mockReturnValueOnce(baseline.promise)
  h.mount()
  h.frame.loadUrl({ kind: 'https', url: 'https://example.test/', title: 'Example' })
  await vi.waitFor(() => expect(h.agent.agentStatus).toHaveBeenCalledOnce())
  const disposed = h.frame.dispose()
  baseline.resolve(h.status('active'))
  await disposed
  expect(h.guests).toHaveLength(0)
  expect(h.listeners.size).toBe(0)
  expect(h.frame.getSnapshot().agentReady).toBe(false)
})
