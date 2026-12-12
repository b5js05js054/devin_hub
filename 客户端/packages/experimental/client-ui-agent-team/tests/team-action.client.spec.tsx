// @vitest-environment jsdom

import { Profiler } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  TeamMemberProjection, TeamProjection, TeamTaskId, TeamTaskView as TeamTask,
} from '@deepseek-ai/dsh-experimental-agent-team/client'
import type {
  SessionListState, SessionProjectionMap, SessionSnapshot, SessionSummary, UseProjection,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { TeamAction, type TeamActionInjected, type TeamActionProps } from '../src/client/TeamAction.tsx'
import { TeamJobs } from '../src/client/TeamJobs.tsx'
import type { JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import { en, zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const SESSION = 'lead' as SessionId
const WORKER = 'worker-id' as SessionId
const TASK_1 = 'task-1' as TeamTaskId
const TASK_2 = 'task-2' as TeamTaskId
const task: TeamTask = {
  id: TASK_1,
  revision: 1,
  subject: 'Implement runtime',
  description: 'Build the Team runtime',
  status: 'in_progress',
  ownerName: 'lead',
  blockedBy: [],
  writeScopes: ['src'],
  ready: false,
  writeScopeWarnings: ['write scopes overlap with task-2'],
}
const lead: TeamMemberProjection = { id: SESSION, name: 'lead', role: 'lead', phase: 'active' }
const worker: TeamMemberProjection = {
  id: WORKER, name: 'worker', role: 'teammate', phase: 'active',
}
const team: TeamProjection = { members: [lead, worker], tasks: [task] }

type Projections = SessionListState['projectionsBySession']

function summary(id: SessionId, running: boolean): SessionSummary {
  return { id, displayTitle: id, running, retainedBy: {}, blank: false, updatedAt: 0 }
}

function bench(options: {
  projections?: Projections
  sessionId?: SessionId
  parentSessionId?: SessionId
  openState?: SessionSnapshot['openState']
  statuses?: SessionStatusSnapshot
  running?: Record<SessionId, boolean>
} = {}) {
  const sessionId = options.sessionId ?? SESSION
  const byId: Record<SessionId, SessionSummary> = {}
  for (const [id, running] of Object.entries(options.running ?? {}) as [SessionId, boolean][]) byId[id] = summary(id, running)
  const sessions = createSnapshotStore<SessionListState>({
    ids: Object.keys(byId) as SessionId[], byId, phase: 'ready',
    projectionsBySession: options.projections ?? { [SESSION]: { state: 'ready', error: null, values: { agentTeam: team } } },
  })
  const statuses = createSnapshotStore<SessionStatusSnapshot>(options.statuses ?? new Map())
  const session = createSnapshotStore<SessionSnapshot>({
    sessionId,
    pendingSubmissions: [],
    running: false,
    subagent: options.parentSessionId === undefined
      ? null
      : { address: { parentSessionId: options.parentSessionId, childSessionId: sessionId, mode: 'continuable' } },
    removed: false,
    openState: options.openState ?? 'open',
    openError: null,
    hasMore: false,
    loadingOlder: false,
    promptError: null,
    blank: false,
    lastAgentError: null,
    promptAttempted: false,
    awaitingFirstTurn: false,
  })
  const useSessions = bindSnapshotSelector(sessions)
  const injected: TeamActionInjected = { openTeammate: vi.fn(), openSubagent: vi.fn(), selectMode: vi.fn(async () => {}) }
  const props: TeamActionProps = {
    sessionId,
    useSession: bindSnapshotSelector(session),
    useProjection: ((key: string, select?: (value: unknown) => unknown) => {
      const value = useSessions(state => state.projectionsBySession[sessionId]?.values[
        key as keyof SessionListState['projectionsBySession'][SessionId]['values']
      ])
      return select === undefined ? value : select(value)
    }) as UseProjection,
    useSessions,
    useSessionStatus: bindSnapshotSelector(statuses),
    renderSlot: () => null,
    renderFactorySlot: () => null,
    ...injected,
    t: makeTranslate(zh, commonZh),
  } as TeamActionProps
  return { props, injected, sessions, statuses, session }
}

function openPanel(): void {
  fireEvent.click(screen.getByRole('button', { name: /智能体团队/u }))
}

function setProjectionSnapshot(
  sessions: ReturnType<typeof bench>['sessions'],
  sessionId: SessionId,
  snapshot: Projections[SessionId],
): void {
  act(() => {
    const current = sessions.getSnapshot()
    sessions.set({ ...current, projectionsBySession: { ...current.projectionsBySession, [sessionId]: snapshot } })
  })
}

function setProjection(sessions: ReturnType<typeof bench>['sessions'], sessionId: SessionId, value: TeamProjection): void {
  setProjectionSnapshot(sessions, sessionId, { state: 'ready', error: null, values: { agentTeam: value } })
}

describe('TeamAction', () => {
  it('changes the root Team mode through its injected action without hiding existing tasks', async () => {
    const b = bench()
    setProjection(b.sessions, SESSION, { ...team, enabled: false })
    const selectMode = vi.fn(async (_sessionId: SessionId, _enabled: boolean) => {})
    render(<TeamAction {...b.props} selectMode={selectMode} />)
    openPanel()
    const toggle = await screen.findByRole('switch', { name: /团队模式|Team mode/u })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(selectMode).toHaveBeenCalledWith(SESSION, true)
    expect(screen.getByText('Implement runtime')).toBeTruthy()
  })

  it('offers identity for owned Team job rows without changing job statuses', () => {
    const identity = vi.fn((_name: string, _input: object) => <span>Provider identity</span>)
    const jobs: JobView[] = ['running', 'completed'].map((status, index) => ({ id: `job-${index}` as JobView['id'],
      owner: SESSION, label: 'expert:fake', kind: 'expert', status: status as JobView['status'], startedAt: 1, output: { total: 0, earliest: 0 } }))
    render(<TeamJobs {...bench().props} useJobs={select => select({ rows: { [SESSION]: jobs }, observed: {} })}
      watchRows={() => () => {}} renderFactorySlot={identity} />)
    expect(screen.getAllByText('Provider identity')).toHaveLength(2)
    expect(identity).toHaveBeenCalledWith('delegation.identity', { parentSessionId: SESSION, jobId: 'job-0' })
    expect(identity).toHaveBeenCalledWith('delegation.identity', { parentSessionId: SESSION, jobId: 'job-1' })
  })

  it('renders the Lead projection and applies later projection frames without any user action', async () => {
    const b = bench()
    render(<TeamAction {...b.props} />)
    expect(screen.getByRole('button', { name: /智能体团队/u }).textContent).toBe(zh.trigger)
    openPanel()
    expect(await screen.findByText('Implement runtime')).toBeTruthy()
    expect(screen.getByText('写入范围与 task-2 重叠')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /刷新|Refresh/u })).toBeNull()

    setProjection(b.sessions, SESSION, {
      members: [lead, worker, { id: 'worker-b' as SessionId, name: 'worker-b', role: 'teammate', phase: 'provisioning' }],
      tasks: [task, { ...task, id: TASK_2, subject: 'Pushed task', status: 'pending', ready: true, writeScopeWarnings: [] }],
    })
    expect(screen.getByText('Pushed task')).toBeTruthy()
    expect(screen.getByRole('button', { name: /worker-b/u })).toHaveProperty('disabled', true)
    expect(screen.getByRole('heading', { name: '成员3' })).toBeTruthy()
  })

  it.each([
    ['zh', zh, '写入范围与 task-23 重叠'],
    ['en', en, 'Write scopes overlap with task-23'],
  ] as const)('shows the conflicting task ID on a pending card in %s and preserves unknown warnings', (_language, locale, expected) => {
    const b = bench()
    const unknown = 'write scopes overlap with task-23 in generated files only'
    const { ownerName: _ownerName, ...unowned } = task
    setProjection(b.sessions, SESSION, { ...team, tasks: [
      { ...unowned, status: 'pending', ready: true, writeScopeWarnings: ['write scopes overlap with task-23', unknown] },
      { ...task, id: 'task-23' as TeamTaskId, subject: 'Active writer', writeScopeWarnings: [] },
    ] })
    render(<TeamAction {...b.props} t={makeTranslate(locale)} />)
    fireEvent.click(screen.getByRole('button', { name: locale.trigger }))
    expect(screen.getByText(unknown)).toBeTruthy()
    expect(screen.getByText(expected)).toBeTruthy()
  })

  it.each(['completed', 'deleted'] as const)('hides stale write warnings for a %s task from a legacy projection', (status) => {
    const b = bench()
    render(<TeamAction {...b.props} />)
    openPanel()
    setProjection(b.sessions, SESSION, { ...team, tasks: [{ ...task, status }] })
    expect(screen.getByText('写入范围: src')).toBeTruthy()
    expect(screen.queryByText(/task-2/u)).toBeNull()
  })

  it('overlays live Session status and the durable model selection on roster rows', () => {
    const statuses: SessionStatusSnapshot = new Map([[WORKER, { running: true, pendingInteraction: undefined, completionUnread: false }]])
    const b = bench({
      statuses,
      running: { [SESSION]: true },
      projections: {
        [SESSION]: {
          state: 'ready', error: null,
          values: { agentTeam: team, modelSelection: { lastUsed: null, next: { provider: 'p', model: 'lead-model' } } },
        },
        [WORKER]: {
          state: 'ready', error: null,
          values: { modelSelection: { lastUsed: { provider: 'p', model: 'worker-model' }, next: { provider: 'p', model: 'worker-model' } } },
        },
      },
    })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.getByRole('button', { name: new RegExp(`lead.*${zh['memberStatus.running']}.*lead-model`, 'u') })).toBeTruthy()
    const row = screen.getByRole('button', { name: new RegExp(`worker.*${zh['memberStatus.running']}.*worker-model`, 'u') })
    expect(row.querySelector('[data-state="ongoing"]')).not.toBeNull()

    act(() => { b.statuses.set(new Map([[WORKER, { running: false, pendingInteraction: undefined, completionUnread: false }]])) })
    expect(screen.getByRole('button', { name: /^worker.*未运行/u })).toBeTruthy()

    act(() => {
      b.statuses.set(new Map())
      b.sessions.update((draft) => { draft.byId[WORKER] = summary(WORKER, true) })
    })
    expect(screen.getByRole('button', { name: /^worker.*运行中/u })).toBeTruthy()
  })

  it('reads the Lead projection from an addressed teammate conversation', () => {
    const b = bench({ sessionId: WORKER, parentSessionId: SESSION })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.getByText('Implement runtime')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^worker/u }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^lead/u }))
    expect(b.injected.openTeammate).toHaveBeenCalledWith(WORKER, SESSION)
  })

  it('reads the root board from a grandchild and stops at an independent host fork', () => {
    const expert = 'expert-id' as SessionId
    const original = 'fork-origin' as SessionId
    const b = bench({ sessionId: expert, parentSessionId: WORKER, projections: {
      [SESSION]: { state: 'ready', error: null, values: { agentTeam: team } },
      [WORKER]: { state: 'ready', error: null, values: { agentTeam: { members: [], tasks: [] } } },
      [original]: { state: 'ready', error: null, values: { agentTeam: { members: [], tasks: [{ ...task, subject: 'Private task from another tree' }] } } },
    } })
    b.sessions.update((draft) => {
      draft.byId[WORKER] = { ...summary(WORKER, false), parentId: SESSION, origin: 'subagent' }
      draft.byId[SESSION] = { ...summary(SESSION, false), parentId: original }
    })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.queryByText('Implement runtime')).toBeTruthy()
    expect(screen.queryByText('Private task from another tree')).toBeNull()
    setProjection(b.sessions, SESSION, { ...team, tasks: [{ ...task, subject: 'Latest root change' }] })
    expect(screen.getByText('Latest root change')).toBeTruthy()
  })

  it.each([false, true])('accepts shared baselines and late capability updates (teammate page: %s)', (addressed) => {
    const b = bench({
      ...(addressed ? { sessionId: WORKER, parentSessionId: SESSION } : {}),
      projections: {}, openState: 'loading',
    })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.getByRole('status').textContent).toBe(zh.loading)
    act(() => { b.session.set({ ...b.session.getSnapshot(), openState: 'open' }) })
    expect(screen.getByRole('status').textContent).toBe(zh.unavailable)
    setProjectionSnapshot(b.sessions, SESSION, { state: 'idle', error: null, values: { agentTeam: team } })
    expect(screen.getByText('Implement runtime')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    setProjectionSnapshot(b.sessions, SESSION, { state: 'idle', error: null, values: {} })
    expect(screen.getByRole('status').textContent).toBe(zh.unavailable)
    setProjection(b.sessions, SESSION, { members: [lead], tasks: [] })
    expect(screen.getByText(zh.empty)).toBeTruthy()
  })

  it('waits for the shared Session list and accepts cached projections without an explicit read', () => {
    const b = bench({ projections: {} })
    b.sessions.update((draft) => { draft.phase = 'pending' })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.getByRole('status').textContent).toBe(zh.loading)
    act(() => { b.sessions.set({
      ...b.sessions.getSnapshot(), phase: 'ready',
      projectionsBySession: { [SESSION]: { state: 'idle', error: null, values: { agentTeam: team } } },
    }) })
    expect(screen.getByText('Implement runtime')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it.each([false, true])('ignores unrelated Session updates (teammate page: %s)', (addressed) => {
    const b = bench(addressed ? { sessionId: WORKER, parentSessionId: SESSION } : {})
    const onRender = vi.fn()
    render(<Profiler id="team" onRender={onRender}><TeamAction {...b.props} /></Profiler>)
    openPanel()
    onRender.mockClear()

    act(() => {
      const current = b.sessions.getSnapshot()
      const projectionsBySession = Object.fromEntries(Object.entries(current.projectionsBySession)
        .map(([id, snapshot]) => [id, { ...snapshot }]))
      b.sessions.set({
        ...current,
        byId: { ...current.byId, ['unrelated' as SessionId]: summary('unrelated' as SessionId, true) },
        projectionsBySession: {
          ...projectionsBySession,
          ['unrelated' as SessionId]: { state: 'ready', error: null, values: { agentTeam: { members: [], tasks: [] } } },
        },
      })
      b.statuses.set(new Map([['unrelated' as SessionId, { running: true, pendingInteraction: undefined, completionUnread: false }]]))
    })
    expect(onRender).not.toHaveBeenCalled()

    setProjectionSnapshot(b.sessions, WORKER, {
      state: 'ready', error: null,
      values: { modelSelection: { lastUsed: null, next: { provider: 'p', model: 'updated-worker-model' } } },
    })
    expect(screen.getByRole('button', { name: /worker.*updated-worker-model/u })).toBeTruthy()
    setProjection(b.sessions, SESSION, { ...team, tasks: [{ ...task, subject: 'Updated parent task' }] })
    expect(screen.getByText('Updated parent task')).toBeTruthy()
  })

  it('shows capability absence after a successful read instead of loading forever', () => {
    const b = bench({ projections: { [SESSION]: { state: 'ready', error: null, values: {} } } })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.queryByText(zh.loading)).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Team 暂不可用')
  })

  it('surfaces a Team projection failure beside the last valid state', () => {
    const b = bench({
      projections: { [SESSION]: { state: 'ready', error: null, values: { agentTeam: { ...team, failure: 'revision is not contiguous' } } } },
    })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.getByRole('alert').textContent).toBe('团队持久记录无效：revision is not contiguous')
    expect(screen.getByText('Implement runtime')).toBeTruthy()
  })

  it('renders roster/task state variants and reports navigation failures', () => {
    const { ownerName: _ownerName, ...unownedTask } = task
    const b = bench({
      projections: {
        [SESSION]: {
          state: 'ready', error: null,
          values: {
            agentTeam: {
              members: [
                lead,
                worker,
                { id: 'failed-id' as SessionId, name: 'failed-worker', role: 'teammate', phase: 'failed', error: 'provider failed' },
                { id: 'provisioning-id' as SessionId, name: 'provisioning-worker', role: 'teammate', phase: 'provisioning' },
              ],
              tasks: [
                { ...unownedTask, id: 'ready-task' as TeamTaskId, status: 'pending', ready: true },
                { ...unownedTask, id: 'blocked-task' as TeamTaskId, status: 'pending', ready: false, blockedBy: [TASK_1] },
                { ...task, id: 'completed-task' as TeamTaskId, status: 'completed', ownerName: 'worker' },
              ],
            },
          },
        },
      },
    })
    b.injected.openTeammate = vi.fn(() => { throw new Error('navigation failed') })
    render(<TeamAction {...b.props} {...b.injected} />)
    openPanel()
    expect(screen.getByText('provider failed')).toBeTruthy()
    expect(screen.getByText(zh.ready)).toBeTruthy()
    expect(screen.getByText(zh.blocked)).toBeTruthy()
    expect(screen.getAllByText('Owner: 未分配')).toHaveLength(2)
    expect(screen.getByText('Owner: worker')).toBeTruthy()
    const failedMember = screen.getByRole<HTMLButtonElement>('button', { name: /failed-worker/u })
    const provisioningMember = screen.getByRole<HTMLButtonElement>('button', { name: /provisioning-worker/u })
    expect(failedMember.disabled).toBe(true)
    expect(failedMember.querySelector('[data-state="error"]')).not.toBeNull()
    expect(provisioningMember.disabled).toBe(true)
    expect(provisioningMember.querySelector('[data-state="ongoing"]')).not.toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^lead/u }).disabled).toBe(true)
    const tasks = [...document.querySelectorAll('article')]
    expect(tasks.map(card => card.querySelector('[data-state]')?.getAttribute('data-state')))
      .toEqual(['idle', 'warning', 'done'])
    for (const card of tasks) expect(card.querySelector('button, input, select, textarea')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /^worker/u }))
    expect(screen.getByRole('alert').textContent).toBe('Error: navigation failed')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /智能体团队/u }))
  })

  it('closes the panel and clears a navigation failure when the conversation switches sessions', () => {
    const b = bench()
    b.injected.openTeammate = vi.fn(() => { throw new Error('navigation failed') })
    const rendered = render(<TeamAction {...b.props} {...b.injected} />)
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: /^worker/u }))
    expect(screen.getByRole('alert')).toBeTruthy()

    const next = bench({ sessionId: 'next-lead' as SessionId, projections: {}, openState: 'loading' })
    rendered.rerender(<TeamAction {...next.props} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    openPanel()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe(zh.loading)
  })

  it('keeps panel interactions open and dismisses on outside pointer or Escape', () => {
    const b = bench()
    const rendered = render(<TeamAction {...b.props} />)
    const trigger = screen.getByRole('button', { name: /智能体团队/u })
    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog')
    expect(rendered.container.contains(panel)).toBe(false)
    expect(document.activeElement).toBe(panel)
    fireEvent.pointerDown(panel)
    expect(screen.getByRole('dialog')).toBe(panel)
    fireEvent.pointerDown(trigger)
    expect(screen.getByRole('dialog')).toBe(panel)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(trigger)
    fireEvent.keyDown(screen.getByRole('button', { name: /^worker/u }), { key: 'Enter' })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: /^worker/u }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([true, false])('clamps a long task description behind an expand toggle (ResizeObserver: %s)', async (resizeObserver) => {
    if (!resizeObserver) vi.stubGlobal('ResizeObserver', undefined)
    const scrollHeight = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(120)
    const clientHeight = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(60)
    try {
      render(<TeamAction {...bench().props} />)
      fireEvent.click(screen.getByRole('button', { name: /智能体团队/u }))
      const expand = await screen.findByRole('button', { name: zh['task.expand'] })
      const description = screen.getByText('Build the Team runtime')
      expect(expand.getAttribute('aria-expanded')).toBe('false')
      expect(description.className).not.toBe('')

      fireEvent.click(expand)
      const collapse = screen.getByRole('button', { name: zh['task.collapse'] })
      expect(collapse.getAttribute('aria-expanded')).toBe('true')
      expect(screen.getByText('Build the Team runtime').className).toBe('')

      fireEvent.click(collapse)
      expect(screen.getByRole('button', { name: zh['task.expand'] })).toBeTruthy()
    } finally {
      scrollHeight.mockRestore()
      clientHeight.mockRestore()
    }
  })

  it('opens on hover and preserves the trigger-to-panel crossing grace', async () => {
    vi.useFakeTimers()
    const advance = async (duration: number): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(duration) })
    }
    const b = bench()
    const rendered = render(<TeamAction {...b.props} />)
    const trigger = screen.getByRole('button', { name: /智能体团队/u })
    const root = trigger.parentElement!

    fireEvent.mouseEnter(trigger)
    await advance(149)
    expect(screen.queryByRole('dialog')).toBeNull()
    await advance(1)
    const panel = screen.getByRole('dialog')

    fireEvent.mouseEnter(trigger)
    expect(screen.getByRole('dialog')).toBe(panel)

    fireEvent.mouseLeave(root)
    fireEvent.mouseEnter(panel)
    await advance(120)
    expect(screen.getByRole('dialog')).toBe(panel)

    fireEvent.mouseLeave(panel)
    await advance(119)
    expect(screen.getByRole('dialog')).toBe(panel)
    await advance(1)
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.mouseEnter(trigger)
    fireEvent.mouseLeave(root, { relatedTarget: document.body })
    rendered.unmount()
    await advance(150)
  })

  it('pins a click-opened panel through hover-out until explicit dismissal', async () => {
    vi.useFakeTimers()
    const advance = async (duration: number): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(duration) })
    }
    render(<TeamAction {...bench().props} />)
    const trigger = screen.getByRole('button', { name: /智能体团队/u })
    const root = trigger.parentElement!

    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog')
    fireEvent.mouseEnter(trigger)
    fireEvent.mouseLeave(root)
    await advance(300)
    expect(screen.getByRole('dialog')).toBe(panel)
    fireEvent.mouseEnter(panel)
    fireEvent.mouseLeave(panel)
    await advance(300)
    expect(screen.getByRole('dialog')).toBe(panel)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.mouseEnter(trigger)
    await advance(150)
    const hovered = screen.getByRole('dialog')
    fireEvent.click(trigger)
    fireEvent.mouseLeave(root)
    await advance(300)
    expect(screen.getByRole('dialog')).toBe(hovered)
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.mouseEnter(trigger)
    fireEvent.mouseLeave(root)
    await advance(300)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens by click only while the trigger is collapsed to its icon', async () => {
    vi.useFakeTimers()
    const advance = async (duration: number): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(duration) })
    }
    render(<TeamAction {...bench().props} />)
    const trigger = screen.getByRole('button', { name: /智能体团队/u })
    const label = screen.getByText(zh.trigger)
    const computedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation(element =>
      element === label ? { display: 'none' } as CSSStyleDeclaration : computedStyle(element))

    fireEvent.mouseEnter(trigger)
    await advance(300)
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('keeps projection updates live without polling while pinned', async () => {
    vi.useFakeTimers()
    const b = bench()
    render(<TeamAction {...b.props} />)
    openPanel()
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    setProjection(b.sessions, SESSION, { ...team, tasks: [{ ...task, subject: 'Pushed while pinned' }] })
    expect(screen.getByText('Pushed while pinned')).toBeTruthy()
  })

  it('keeps an accessible trigger name when its label is collapsed', () => {
    render(<TeamAction {...bench().props} />)
    screen.getByText(zh.trigger).style.display = 'none'
    expect(screen.getByRole('button', { name: zh.trigger })).toBeTruthy()
  })

  it('dismisses a hovered panel with Escape without stealing composer focus', async () => {
    vi.useFakeTimers()
    render(<><textarea aria-label="Composer" /><TeamAction {...bench().props} /></>)
    const composer = screen.getByRole('textbox')
    composer.focus()
    fireEvent.mouseEnter(screen.getByRole('button', { name: zh.trigger }))
    await act(async () => { await vi.advanceTimersByTimeAsync(150) })
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(composer, { key: 'a' })
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(composer, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(composer)
  })
})

describe('ordinary subagents of the Lead', () => {
  const EXPERT = 'expert-id' as SessionId
  const EXTERNAL = 'external-id' as SessionId
  const catalog: SessionProjectionMap['subagentCatalog'] = [
    { id: WORKER, createdAt: 1, mode: 'continuable', label: 'worker' },
    { id: EXPERT, createdAt: 2, mode: 'one-shot', label: 'expert:code-reviewer' },
    { id: EXTERNAL, createdAt: 3, mode: 'external' },
  ]
  const idle = { pendingInteraction: undefined, completionUnread: false }

  /** Lead projection values; `null` leaves the catalog unprojected. */
  function leadProjection(
    subagentCatalog: SessionProjectionMap['subagentCatalog'] | null = catalog,
    agentTeam: TeamProjection = { members: [lead, worker], tasks: [] },
  ): Projections {
    return {
      [SESSION]: {
        state: 'ready', error: null,
        values: subagentCatalog === null ? { agentTeam } : { agentTeam, subagentCatalog },
      },
    }
  }

  it('annotates only actual local children without promoting expert-like labels into members', () => {
    const b = bench({ projections: leadProjection() })
    const identity = vi.fn((_name: string, _input: object) => <span>Provider identity</span>)
    render(<TeamAction {...b.props} renderFactorySlot={identity} />)
    openPanel()
    expect(screen.getByRole('heading', { name: '成员2' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '子智能体2' })).toBeTruthy()
    expect(screen.getByText('Provider identity')).toBeTruthy()
    expect(identity).toHaveBeenCalledWith('delegation.identity', { parentSessionId: SESSION, childSessionId: EXPERT })
    expect(identity).not.toHaveBeenCalledWith('delegation.identity', { parentSessionId: SESSION, childSessionId: EXTERNAL })
    expect(b.sessions.getSnapshot().projectionsBySession[SESSION]?.values.agentTeam?.members).toEqual([lead, worker])
  })

  it('lists children outside the roster under their own heading and opens each by its own mode', () => {
    const b = bench({ projections: leadProjection() })
    render(<TeamAction {...b.props} />)
    openPanel()
    expect(screen.getByRole('heading', { name: '成员2' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '子智能体2' })).toBeTruthy()
    // A teammate is a catalog child too; its roster card is the only one.
    expect(screen.getAllByRole('button', { name: /^worker/u })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: /^expert:code-reviewer.*未运行/u }))
    expect(b.injected.openSubagent).toHaveBeenCalledExactlyOnceWith(SESSION, EXPERT, 'one-shot')
    expect(b.injected.openTeammate).not.toHaveBeenCalled()

    // An external execution has no conversation to open and no label to show.
    const external = screen.getByRole<HTMLButtonElement>('button', { name: /^external-id/u })
    expect(external.disabled).toBe(true)
    expect(external.textContent).toBe(`external-id${zh['subagentStatus.external']}`)

    setProjectionSnapshot(b.sessions, SESSION, leadProjection([
      ...catalog, { id: 'late-id' as SessionId, createdAt: 4, mode: 'continuable', label: 'late-expert' },
    ])[SESSION]!)
    expect(screen.getByRole('heading', { name: '子智能体3' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^late-expert/u }))
    expect(b.injected.openSubagent).toHaveBeenLastCalledWith(SESSION, 'late-id', 'continuable')
  })

  it('overlays running, completed, and inactive activity on subagent rows', () => {
    const b = bench({
      projections: leadProjection(),
      statuses: new Map([[EXPERT, { running: true, ...idle }]]),
    })
    render(<TeamAction {...b.props} />)
    openPanel()
    const running = screen.getByRole('button', { name: /^expert:code-reviewer.*运行中/u })
    expect(running.querySelector('[data-state="ongoing"]')).not.toBeNull()

    act(() => {
      b.statuses.set(new Map())
      b.sessions.update((draft) => {
        draft.byId[EXPERT] = { ...summary(EXPERT, false), projectionValues: { subagentTiming: { settledMs: 5, lastTurnCompleted: true } } }
      })
    })
    const completed = screen.getByRole('button', { name: /^expert:code-reviewer.*已完成/u })
    expect(completed.querySelector('[data-state="done"]')).not.toBeNull()

    act(() => {
      b.sessions.update((draft) => {
        draft.byId[EXPERT] = { ...summary(EXPERT, false), projectionValues: { subagentTiming: { settledMs: 5, lastTurnCompleted: false } } }
      })
    })
    const inactive = screen.getByRole('button', { name: /^expert:code-reviewer.*未运行/u })
    expect(inactive.querySelector('[data-state]')).toBeNull()

    act(() => { b.sessions.update((draft) => { draft.byId[EXPERT] = summary(EXPERT, true) }) })
    expect(screen.getByRole('button', { name: /^expert:code-reviewer.*运行中/u })).toBeTruthy()
  })

  it('marks the current subagent conversation, keeps it inert, and still opens the Lead', () => {
    const b = bench({ sessionId: EXPERT, parentSessionId: SESSION, projections: leadProjection() })
    render(<TeamAction {...b.props} />)
    openPanel()
    const current = screen.getByRole<HTMLButtonElement>('button', { name: /^expert:code-reviewer/u })
    expect(current.disabled).toBe(true)
    expect(current.textContent).toContain(zh.current)
    fireEvent.click(screen.getByRole('button', { name: /^lead/u }))
    expect(b.injected.openTeammate).toHaveBeenCalledWith(EXPERT, SESSION)
    expect(b.injected.openSubagent).not.toHaveBeenCalled()
  })

  it('omits the section when the Lead has no child outside its roster', () => {
    const none = bench({ projections: leadProjection(null) })
    const first = render(<TeamAction {...none.props} />)
    openPanel()
    expect(screen.getByRole('heading', { name: '成员2' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /子智能体/u })).toBeNull()
    first.unmount()

    const rosterOnly = bench({ projections: leadProjection([catalog[0]!]) })
    render(<TeamAction {...rosterOnly.props} />)
    openPanel()
    expect(screen.queryByRole('heading', { name: /子智能体/u })).toBeNull()
  })

  it('shows subagents beside a lone Lead and keeps the empty task notice', () => {
    const b = bench({ projections: leadProjection(catalog, { members: [lead], tasks: [] }) })
    render(<TeamAction {...b.props} />)
    openPanel()
    // The teammate is absent from this roster, so its catalog child is listed too.
    expect(screen.getByRole('heading', { name: '子智能体3' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^worker/u })).toBeTruthy()
    expect(screen.getByText(zh.empty)).toBeTruthy()
  })

  it('reports a subagent navigation failure', () => {
    const b = bench({ projections: leadProjection() })
    b.injected.openSubagent = vi.fn(() => { throw new Error('navigation failed') })
    render(<TeamAction {...b.props} {...b.injected} />)
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: /^expert:code-reviewer/u }))
    expect(screen.getByRole('alert').textContent).toBe('Error: navigation failed')
  })
})

it('keeps the hover panel open when the pointer returns directly to its trigger', async () => {
  vi.useFakeTimers()
  render(<TeamAction {...bench().props} />)
  const trigger = screen.getByRole('button', { name: zh.trigger })
  fireEvent.mouseOver(trigger, { relatedTarget: document.body })
  await act(async () => { await vi.advanceTimersByTimeAsync(150) })
  const panel = screen.getByRole('dialog')
  fireEvent.mouseOut(trigger, { relatedTarget: panel })
  fireEvent.mouseOver(panel, { relatedTarget: trigger })
  await act(async () => { await vi.advanceTimersByTimeAsync(150) })
  expect(screen.getByRole('dialog')).toBe(panel)
  fireEvent.mouseOut(panel, { relatedTarget: trigger })
  fireEvent.mouseOver(trigger, { relatedTarget: panel })
  await act(async () => { await vi.advanceTimersByTimeAsync(150) })
  expect(screen.getByRole('dialog')).toBe(panel)
})

it('cancels pending hover dismissal when the trigger is activated from the keyboard', async () => {
  vi.useFakeTimers()
  render(<TeamAction {...bench().props} />)
  const trigger = screen.getByRole('button', { name: zh.trigger })
  trigger.focus()
  fireEvent.mouseOver(trigger, { relatedTarget: document.body })
  await act(async () => { await vi.advanceTimersByTimeAsync(150) })
  fireEvent.mouseOut(trigger, { relatedTarget: document.body })
  fireEvent.click(trigger, { detail: 0 })
  await act(async () => { await vi.advanceTimersByTimeAsync(120) })
  expect(screen.getByRole('dialog')).toBe(document.activeElement)
})

it('updates expansion availability on paragraph resize and disconnects its observer', () => {
  const observers: TestResizeObserver[] = []
  class TestResizeObserver implements ResizeObserver {
    observe = vi.fn<ResizeObserver['observe']>()
    unobserve = vi.fn<ResizeObserver['unobserve']>()
    disconnect = vi.fn()
    constructor(readonly callback: ResizeObserverCallback) { observers.push(this) }
  }
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
  const scrollHeight = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(36)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(36)
  const view = render(<TeamAction {...bench().props} />)
  openPanel()
  const paragraph = screen.getByText('Build the Team runtime')
  const observer = observers.find(item => item.observe.mock.calls.some(([target]) => target === paragraph))!
  expect(observer).toBeDefined()
  expect(screen.queryByRole('button', { name: zh['task.expand'] })).toBeNull()
  scrollHeight.mockReturnValue(72)
  act(() => { observer.callback([], observer) })
  expect(screen.getByRole('button', { name: zh['task.expand'] })).toBeTruthy()
  scrollHeight.mockReturnValue(36)
  act(() => { observer.callback([], observer) })
  expect(screen.queryByRole('button', { name: zh['task.expand'] })).toBeNull()
  view.unmount()
  expect(observer.disconnect).toHaveBeenCalledOnce()
})
