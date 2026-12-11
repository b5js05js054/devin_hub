// @vitest-environment jsdom
/** Run-state presentation through the shipped Web roster, Loader, Controller, and renderer. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect } from 'vitest'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import type { SessionFollowFrame, SessionFollowRequest, SessionProjectionValues, SessionWireEvent } from '@deepseek-ai/dsh-api-session-controller/types'
import { SESSION_FORMAT_VERSION, SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import { LocaleSettingsSchema } from '@deepseek-ai/dsh-client-locale/src/locale-settings.ts'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'

const test = createClientTest({ roster: webApp.closure([
  '@deepseek-ai/dsh-client-ui-subagent',
  '@deepseek-ai/dsh-client-ui-workflow-run',
  '@deepseek-ai/dsh-client-ui-user-questions',
  '@deepseek-ai/dsh-client-ui-layout',
]) })
const PARENT = 'run-state-parent' as SessionId
const CHILD = 'run-state-child' as SessionId
const UNCLASSIFIED = 'run-state-unclassified' as SessionId

afterEach(() => { localStorage.clear() })

function event(type: string, seq: number, data: SessionWireEvent['data']): SessionWireEvent {
  return { type, seq, time: 1_700_000_000_000 + seq, data }
}

const WORKFLOW = [
  event('turn/start', 0, { turn: 1 }),
  event('step/start', 1, { turn: 1, step: 1 }),
  event('tool-workflow/run-start', 2, { runId: 'state-run', name: 'State inspection' }),
  event('tool-workflow/agent-start', 3, { runId: 'state-run', seq: 1, label: 'worker', childId: CHILD }),
]

function opening(request: SessionFollowRequest, values: SessionProjectionValues): SessionFollowFrame {
  const address = request.address
  const id = address.kind === 'session' ? address.sessionId : address.childSessionId
  const records = id === PARENT ? WORKFLOW.map(event => ({ type: 'event' as const, event })) : []
  return {
    type: 'snapshot',
    header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false,
      ...(id === PARENT ? {} : { parentSession: PARENT, origin: 'subagent' as const }),
    },
    cursor: id === PARENT ? 3 : -1, records, hasMore: false,
    projections: { asOfSeq: id === PARENT ? 3 : -1, values },
    assistantStream: { revision: 0 },
  }
}

// Both features must consume pending interactions and replace closed outcomes at the next turn.
test('renders live waiting, latest closed outcomes, and durable workflow settlement through the Web Loader', async ({ start, mock }) => {
  const catalog: SessionProjectionValues = { subagentCatalog: [
    { id: CHILD, createdAt: 1, mode: 'continuable', label: 'worker' },
    { id: UNCLASSIFIED, createdAt: 2, mode: 'continuable', label: 'expert:reviewer' },
  ] }
  const childValues: SessionProjectionValues = {
    subagent: { mode: 'continuable', label: 'worker', seq: SessionSeq(1) },
    subagentTiming: { settledMs: 0, active: { since: 100, through: 110 } },
    userQuestions: { active: [{ callId: 'state-question' as NonNullable<SessionProjectionValues['userQuestions']>['active'][number]['callId'], state: 'continued', questions: [
      { id: 'q1', question: 'Choose the next action', options: [{ label: 'Proceed' }] },
    ] }], settled: [] },
    inbox: { 'next-step': [], 'next-turn': [] },
  }
  let preference = 'en'
  let revision = 0
  const localeNamespace = () => ({
    ns: 'locale', schema: LocaleSettingsSchema.toJSON(), value: { preference },
    autoGenerate: true, applies: 'live' as const, secrets: [], revision,
  })
  mock.load({ unary: {
    'settings/describe': () => ({ ok: true, value: { writable: true, hasDocument: true, namespaces: [localeNamespace()] } }),
    'settings/mutate': (_ns: string, ops: { value: string }[]) => {
      preference = ops[0]!.value
      revision += 1
      return { ok: true, value: localeNamespace() }
    },
    'session/list': { ok: true, value: { items: [
      { sessionId: PARENT, updatedAt: 1, running: true, blank: false, agentAvailable: true,
        projections: { kind: 'sequenced', asOfSeq: 3, values: catalog } },
      { sessionId: CHILD, parentSessionId: PARENT, origin: 'subagent', updatedAt: 1, running: true, blank: false, agentAvailable: true,
        projections: { kind: 'sequenced', asOfSeq: 1, values: childValues } },
      { sessionId: UNCLASSIFIED, parentSessionId: PARENT, origin: 'subagent', updatedAt: 1, running: false, blank: false, agentAvailable: false },
    ] } },
  }, stream: {
    'session/follow': ([request], stream) => {
      const follow = request as SessionFollowRequest
      stream.push(opening(follow, follow.address.kind === 'session' && follow.address.sessionId === PARENT ? catalog : childValues))
    },
  } })
  const client = await start()
  await waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[PARENT]).toBeDefined() })
  let child: ReturnType<typeof client.ctx.sessions.retain> | undefined
  let unmount: (() => void) | undefined
  const container = document.createElement('div')
  document.body.append(container)
  try {
    await act(async () => {
      child = client.ctx.sessions.retain({ parentSessionId: PARENT, childSessionId: CHILD, mode: 'continuable' }, { source: 'controllerOperation' })
      await child.ready
      client.ctx.uiWorkspace.openSession(PARENT)
    })
    await waitFor(() => { expect(client.ctx.sessions.binding(PARENT)?.session.getSnapshot().openState).toBe('open') })
    await act(async () => { unmount = client.ctx.uiRenderer.mount(container) })
    await waitFor(() => { expect(document.querySelector('[data-workflow-run]')).not.toBeNull() })
    const panel = document.querySelector<HTMLElement>('[data-workflow-run]')!
    expect(within(panel).getByText('Awaiting user')).toBeTruthy()
    expect(within(panel).getByText('Awaiting user 1')).toBeTruthy()
    expect(panel.getAttribute('data-run-status')).toBe('running')
    fireEvent.click(screen.getByRole('button', { name: /1 subagent running/ }))
    expect(screen.getByRole('treeitem', { name: /worker.*awaiting user/ })).toBeTruthy()
    const unclassified = screen.getByRole('treeitem', { name: /expert:reviewer.*not running/ })
    expect(unclassified.getAttribute('aria-label')).toBe('expert:reviewer continuable · not running')

    await act(async () => {
      mock.streams.push('session/control', { type: 'projection', sessionId: CHILD, key: 'userQuestions', value: { active: [], settled: [] }, seq: 5 })
      await mock.streams.drained('session/control')
    })
    await waitFor(() => { expect(within(panel).queryByText('Awaiting user')).toBeNull() })
    expect(screen.getByRole('treeitem', { name: /worker.*running/ })).toBeTruthy()

    for (const [index, outcome] of ['failed', 'cancelled', 'interrupted', 'stopped', 'completed'].entries()) {
      await act(async () => {
        mock.streams.push('session/control', { type: 'projection', sessionId: CHILD, key: 'subagentTiming',
          value: { settledMs: 100, lastTurnCompleted: outcome === 'completed', lastTurnOutcome: outcome }, seq: 10 + index })
        mock.remote.session.list.mockResolvedValueOnce({ ok: true, value: { items: [
          { sessionId: PARENT, updatedAt: 1, running: true, blank: false, agentAvailable: true },
          { sessionId: CHILD, parentSessionId: PARENT, origin: 'subagent', updatedAt: 2, running: false, blank: false, agentAvailable: false },
          { sessionId: UNCLASSIFIED, parentSessionId: PARENT, origin: 'subagent', updatedAt: 1, running: false, blank: false, agentAvailable: false },
        ] } })
        await client.ctx.sessions.refresh()
        await mock.streams.drained('session/control')
      })
      await waitFor(() => { expect(screen.getByRole('treeitem', { name: new RegExp(`worker.*${outcome}`) })).toBeTruthy() })
    }
    await act(async () => {
      mock.streams.push('session/control', { type: 'projection', sessionId: CHILD, key: 'subagentTiming',
        value: { settledMs: 100, active: { since: 300, through: 300 } }, seq: 20 })
      await mock.streams.drained('session/control')
    })
    await waitFor(() => { expect(screen.getByRole('treeitem', { name: /worker.*not running/ })).toBeTruthy() })
    expect(screen.queryByRole('treeitem', { name: /worker.*completed/ })).toBeNull()

    await act(async () => {
      mock.streams.push('session/control', { type: 'projection', sessionId: CHILD, key: 'userQuestions',
        value: childValues.userQuestions, seq: 21 })
      mock.streams.push('session/follow', { type: 'event', event: event('tool-workflow/agent-end', 4, {
        runId: 'state-run', seq: 1, outcome: 'cancelled',
      }) }, ([request]) => (request as SessionFollowRequest).address.kind === 'session')
      mock.streams.push('session/follow', { type: 'event', event: event('tool-workflow/run-end', 5, {
        runId: 'state-run', stopReason: 'cancelled',
      }) }, ([request]) => (request as SessionFollowRequest).address.kind === 'session')
      await mock.streams.drained('session/control')
      await mock.streams.drained('session/follow')
    })
    await waitFor(() => { expect(panel.getAttribute('data-run-status')).toBe('cancelled') })
    expect(within(panel).getAllByText('Cancelled').length).toBeGreaterThan(0)
    expect(within(panel).queryByText('Awaiting user')).toBeNull()
    expect(screen.getByRole('treeitem', { name: /worker.*awaiting user/ })).toBeTruthy()

    await act(async () => { client.ctx.locale.setLocale('zh') })
    expect(screen.getByRole('treeitem', { name: /worker.*等待用户/ })).toBeTruthy()
    expect(within(panel).getAllByText('已取消').length).toBeGreaterThan(0)
    await act(async () => { client.ctx.locale.setLocale('en') })

    await act(async () => { await client.unload('@deepseek-ai/dsh-client-ui-workflow-run') })
    expect(document.querySelector('[data-workflow-run]')).toBeNull()
    await act(async () => { await client.unload('@deepseek-ai/dsh-client-ui-subagent') })
    expect(screen.queryByRole('tree', { name: 'Subagents' })).toBeNull()
  } finally {
    await act(async () => { unmount?.() })
    container.remove()
    child?.release()
  }
}, 180_000)
