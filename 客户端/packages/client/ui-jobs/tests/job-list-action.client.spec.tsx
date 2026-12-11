// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { JobsSnapshot, JobView, ObservedJob } from '@deepseek-ai/dsh-api-job-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { JobListAction, RecoveryJobs, type JobListActionProps } from '../src/client/JobListAction.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const SESSION = 'session' as SessionId
const t: JobListActionProps['t'] = makeTranslate(zh)

/** A running job with nothing retained yet. */
function job(over: Partial<JobView> = {}): JobView {
  return {
    id: 'bash-1' as JobView['id'],
    kind: 'bash',
    label: 'pnpm run build',
    status: 'running',
    startedAt: 1_700_000_000_000,
    output: { total: 0, earliest: 0 },
    ...over,
  }
}

/** A job that left retained output behind, so its row offers a panel even once settled. */
function outputJob(over: Partial<JobView> = {}): JobView {
  return job({ output: { total: 12, earliest: 0 }, ...over })
}

function props(
  jobs: readonly JobView[],
  observe: JobListActionProps['observe'] = () => () => {},
  observed: Readonly<Record<string, ObservedJob>> = {},
  killJob: JobListActionProps['killJob'] = async () => true,
  watchRows: JobListActionProps['watchRows'] = () => () => {},
): JobListActionProps {
  const jobsState: JobsSnapshot = { rows: jobs.length > 0 ? { [SESSION]: jobs } : {}, observed }
  function useJobs<T>(select: (value: JobsSnapshot) => T): T {
    return select(jobsState)
  }
  return { sessionId: SESSION, useJobs, watchRows, observe, killJob, renderFactorySlot: () => null, t } as JobListActionProps
}

function openList(): void {
  fireEvent.click(screen.getAllByRole('button')[0]!)
}

describe('session recovery job roster', () => {
  it('filters unowned and foreign jobs and releases observation when list access is revoked', () => {
    const stopObserving = vi.fn()
    const observe = vi.fn(() => stopObserving)
    const base = props([outputJob({ owner: SESSION, label: 'My job' }), job({ label: 'Global job' }),
      job({ owner: 'other' as SessionId, label: 'Other job' })], observe)
    const view = render(<RecoveryJobs {...base} isCurrentSession={() => true} useRemoteAccess={() => true} />)
    expect(screen.queryByText('Global job')).toBeNull()
    expect(screen.queryByText('Other job')).toBeNull()
    expect(observe).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /My job/ }))
    expect(observe).toHaveBeenCalledWith(SESSION, 'bash-1')
    view.rerender(<RecoveryJobs {...base} isCurrentSession={() => true} useRemoteAccess={action => action === 'job/list'} />)
    expect(stopObserving).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button')).toBeNull()
    view.rerender(<RecoveryJobs {...base} isCurrentSession={() => true} useRemoteAccess={() => false} />)
    expect(screen.getByText(zh['recovery.denied'])).toBeDefined()
    expect(screen.queryByText('My job')).toBeNull()
  })
})

describe('JobListAction visibility', () => {
  it('offers identity beside live and settled job rows using the real owner, never their labels', () => {
    const identity = vi.fn((_name: string, _input: object) => <span>Provider identity</span>)
    render(<JobListAction {...props([job({ owner: SESSION, label: 'expert:fake' }),
      job({ id: 'settled' as JobView['id'], owner: SESSION, status: 'completed' }),
      job({ id: 'unowned' as JobView['id'] })])} renderFactorySlot={identity} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: /已结束/ }))
    expect(screen.getAllByText('Provider identity')).toHaveLength(2)
    expect(identity).toHaveBeenCalledWith('delegation.identity', { parentSessionId: SESSION, jobId: 'bash-1' })
    expect(identity).toHaveBeenCalledWith('delegation.identity', { parentSessionId: SESSION, jobId: 'settled' })
    expect(identity).not.toHaveBeenCalledWith('delegation.identity', { parentSessionId: SESSION, jobId: 'unowned' })
  })

  it('renders nothing while the session sees no jobs', () => {
    const { container } = render(<JobListAction {...props([])} />)
    expect(container.innerHTML).toBe('')
  })

  it('watches the session roster while mounted and releases it on unmount', () => {
    const stop = vi.fn()
    const watchRows = vi.fn(() => stop)
    const { unmount } = render(<JobListAction {...props([], undefined, {}, undefined, watchRows)} />)
    expect(watchRows).toHaveBeenCalledWith(SESSION)
    expect(stop).not.toHaveBeenCalled()
    unmount()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it.each([
    [zh, '2 个后台任务', '进行中'],
    [en, '2 background jobs', 'Running'],
  ] as const)('uses count-only names and separate live descriptions', (dictionary, count, live) => {
    const translate: JobListActionProps['t'] = makeTranslate(dictionary)
    const view = render(<JobListAction {...props([
      outputJob(),
      job({ id: 'subagent-1' as JobView['id'], kind: 'subagent', label: 'explore' }),
    ])} t={translate} />)
    const trigger = screen.getByRole('button', { name: count })
    const describedBy = trigger.getAttribute('aria-describedby')
    expect(describedBy).not.toBeNull()
    expect(document.getElementById(describedBy!)?.textContent).toBe(live)

    view.rerender(<JobListAction {...props([
      outputJob({ status: 'stopping' }),
      job({ id: 'subagent-1' as JobView['id'], kind: 'subagent', label: 'explore', status: 'stopping' }),
    ])} t={translate} />)
    expect(screen.getByRole('button', { name: count }).getAttribute('aria-describedby')).toBe(describedBy)
    expect(document.getElementById(describedBy!)?.textContent).toBe(live)

    view.rerender(<JobListAction {...props([
      outputJob({ status: 'completed', finishedAt: 1_700_000_003_000 }),
      job({ id: 'subagent-1' as JobView['id'], kind: 'subagent', label: 'explore', status: 'completed', finishedAt: 1_700_000_004_000 }),
    ])} t={translate} />)
    expect(screen.getByRole('button', { name: count }).hasAttribute('aria-describedby')).toBe(false)
  })

  it('falls back to the total when nothing is live', () => {
    render(<JobListAction {...props([
      job({ status: 'completed', finishedAt: 1_700_000_003_000 }),
    ])} />)
    expect(screen.getByRole('button', { name: '1 个后台任务' })).toBeDefined()
  })
})

describe('JobListAction read-only metadata', () => {
  it.each([
    [zh, '归属会话：session', ['运行中', '正在停止', '已完成', '已取消', '已失败']],
    [en, 'Owner session: session', ['running', 'stopping', 'completed', 'cancelled', 'failed']],
  ] as const)('keeps source, owner, lifecycle and producer detail visible together', (dictionary, owner, statuses) => {
    const states = ['running', 'stopping', 'completed', 'killed', 'failed'] as const
    for (const [index, status] of states.entries()) {
      const live = status === 'running' || status === 'stopping'
      const detail = live ? 'waiting for worker' : 'exit code: 3'
      const view = render(<JobListAction {...props([job({
        owner: SESSION, kind: 'external-producer', status,
        ...(live ? { progress: detail } : { detail, finishedAt: 1_700_000_003_000 }),
      })])} t={makeTranslate(dictionary)} />)
      openList()
      const list = within(screen.getByRole('list', { name: dictionary['list.aria'] }))
      expect(list.getByText('external-producer')).toBeDefined()
      expect(list.getByText(owner)).toBeDefined()
      expect(list.getByText(statuses[index]!)).toBeDefined()
      expect(list.getByText(detail)).toBeDefined()
      view.unmount()
    }
  })

  it.each([
    [zh, '归属会话：无归属', '已失败'],
    [en, 'Owner session: unowned', 'failed'],
  ] as const)('labels unowned jobs without inferring the viewing session as owner', (dictionary, owner, status) => {
    render(<JobListAction {...props([job({ status: 'failed', finishedAt: 1_700_000_003_000 })])} t={makeTranslate(dictionary)} />)
    openList()
    expect(screen.getByText(owner)).toBeDefined()
    expect(screen.getByText(status)).toBeDefined()
  })

  it('updates ownership and failure metadata from roster frames without observing output or stopping work', () => {
    const observe = vi.fn(() => () => {})
    const killJob = vi.fn(async () => true)
    const view = render(<JobListAction {...props([job({ owner: SESSION, progress: 'queued remotely' })], observe, {}, killJob)} />)
    openList()
    expect(screen.getByText('归属会话：session')).toBeDefined()
    view.rerender(<JobListAction {...props([job({
      owner: 'other-owner' as SessionId, status: 'failed', detail: 'worker disconnected', finishedAt: 1_700_000_003_000,
    })], observe, {}, killJob)} />)
    expect(screen.queryByText('归属会话：session')).toBeNull()
    expect(screen.getByText('归属会话：other-owner')).toBeDefined()
    expect(screen.getByText('已失败')).toBeDefined()
    expect(screen.getByText('worker disconnected')).toBeDefined()
    expect(observe).not.toHaveBeenCalled()
    expect(killJob).not.toHaveBeenCalled()
  })
})

describe('JobListAction rows', () => {
  it('renders a settled job without retained output as a static row', () => {
    render(<JobListAction {...props([
      job({ id: 'subagent-1' as JobView['id'], kind: 'subagent', label: 'explore the repo', status: 'completed', finishedAt: 1_700_000_003_000 }),
    ])} />)
    expect(screen.getByRole('button', { name: '1 个后台任务' })).toBeDefined()
    openList()
    expect(screen.getByText('explore the repo')).toBeDefined()
    expect(screen.queryByRole('button', { name: zh['row.expandAria'].replace('{label}', 'explore the repo') })).toBeNull()
  })

  it('offers a panel on a live row before any output arrived', () => {
    render(<JobListAction {...props([job({ label: 'warming up' })])} />)
    openList()
    expect(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'warming up') })).toBeDefined()
  })

  it('shows the live progress line alongside the status word', () => {
    render(<JobListAction {...props([job({ status: 'stopping', progress: 'winding down' })])} />)
    openList()
    const list = screen.getByRole('list', { name: zh['list.aria'] })
    expect(within(list).getByText('pnpm run build')).toBeDefined()
    expect(within(list).getByText('winding down')).toBeDefined()
  })

  it('folds the settled tail behind its count while live work exists, and clears on demand', () => {
    const settled = [job({ id: 'bash-2' as JobView['id'], label: 'settled work', status: 'completed', finishedAt: 1_700_000_012_000 })]
    render(<JobListAction {...props([job(), ...settled])} />)
    openList()
    expect(screen.getByRole('list', { name: zh['list.aria'] }).textContent).toBeDefined()
    const toggle = screen.getByRole('button', { name: zh['section.settledCount'].replace('{count}', '1') })
    // Folded by default while something runs; the toggle expands it.
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('settled work')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByText('settled work')).toBeDefined()
    // Clearing hides the tail client-side and drops the whole section line.
    fireEvent.click(screen.getByRole('button', { name: zh['section.clear'] }))
    expect(screen.queryByText('settled work')).toBeNull()
    expect(screen.queryByRole('button', { name: zh['section.clear'] })).toBeNull()
  })

  it('opens the settled tail by default when nothing is live', () => {
    render(<JobListAction {...props([
      job({ status: 'completed', finishedAt: 1_700_000_012_000 }),
    ])} />)
    openList()
    expect(screen.getByText('pnpm run build')).toBeDefined()
    expect(screen.getByRole('button', { name: zh['section.settledCount'].replace('{count}', '1') }).getAttribute('aria-expanded')).toBe('true')
  })

  it('clearing drops an expanded settled panel with its rows', () => {
    const observe = vi.fn(() => () => {})
    render(<JobListAction {...props(
      [outputJob({ id: 'bash-2' as JobView['id'], label: 'settled work', status: 'completed', finishedAt: 1_700_000_012_000 })],
      observe,
    )} />)
    openList()
    // Nothing live: the tail is open; expand the settled row's output panel.
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'settled work') }))
    expect(observe).toHaveBeenCalledWith(SESSION, 'bash-2')
    fireEvent.click(screen.getByRole('button', { name: zh['section.clear'] }))
    expect(screen.queryByText('settled work')).toBeNull()
    expect(screen.queryByRole('button', { name: zh['row.collapseAria'].replace('{label}', 'settled work') })).toBeNull()
  })

  it('shows a settled duration and ticks a live one', () => {
    vi.useFakeTimers({ now: 1_700_000_020_000 })
    render(<JobListAction {...props([
      job({ startedAt: 1_700_000_015_000 }),
      job({ id: 'bash-2' as JobView['id'], status: 'completed', startedAt: 1_700_000_000_000, finishedAt: 1_700_000_012_000 }),
      job({ id: 'bash-3' as JobView['id'], status: 'completed', startedAt: 1_699_996_200_000, finishedAt: 1_700_000_000_000 }),
      job({ id: 'bash-4' as JobView['id'], status: 'completed', startedAt: 1_699_999_900_000, finishedAt: 1_699_999_972_000 }),
    ])} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['section.settledCount'].replace('{count}', '3') }))
    expect(screen.getByText('5秒')).toBeDefined()
    expect(screen.getByText('12秒')).toBeDefined()
    expect(screen.getByText('1小时3分')).toBeDefined()
    expect(screen.getByText('1分12秒')).toBeDefined()
    act(() => { vi.advanceTimersByTime(1_000) })
    expect(screen.getByText('6秒')).toBeDefined()
  })

  it('lists rows with kind, label, lifecycle and detail', () => {
    render(<JobListAction {...props([
      outputJob(),
      outputJob({ id: 'bash-2' as JobView['id'], status: 'failed', detail: 'exit code: 3', finishedAt: 1_700_000_002_000 }),
    ])} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['section.settledCount'].replace('{count}', '1') }))
    const list = screen.getByRole('list', { name: zh['list.aria'] })
    const items = within(list).getAllByRole('listitem')
    // The section line is a listitem too now: live row, section, settled row.
    expect(items).toHaveLength(3)
    expect(items[0]?.textContent).toContain('pnpm run build')
    expect(items[0]?.textContent).toContain('运行中')
    expect(items[0]?.textContent).toMatch(/小时|分|秒/)
    expect(items[2]?.textContent).toContain('exit code: 3')
  })

  it('orders live rows first by start and settled rows newest-first with tie-breaks', () => {
    const settled = (id: string, label: string, startedAt: number, finishedAt?: number): JobView =>
      job({
        id: id as JobView['id'],
        label,
        status: 'completed',
        startedAt,
        ...finishedAt !== undefined ? { finishedAt } : {},
      })
    render(<JobListAction {...props([
      settled('bash-a', 'settled-a', 10, 100),
      settled('bash-c', 'settled-c', 80, 100),
      settled('bash-b', 'settled-b', 90),
      settled('bash-e', 'settled-e', 95, 50),
      settled('bash-d', 'settled-d', 10, 200),
      job({ id: 'bash-l1' as JobView['id'], label: 'live-1', startedAt: 5 }),
      job({ id: 'bash-l2' as JobView['id'], label: 'live-2', startedAt: 3 }),
    ])} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['section.settledCount'].replace('{count}', '5') }))
    const labels = within(screen.getByRole('list', { name: zh['list.aria'] }))
      .getAllByRole('listitem')
      .map(item => item.querySelector('[title]')?.getAttribute('title'))
      .filter((title): title is string => title != null && !title.startsWith('已运行') && !title.startsWith('耗时'))
    expect(labels).toEqual([
      'live-2', 'live-1', 'settled-d', 'settled-a', 'settled-c', 'settled-b', 'settled-e',
    ])
    expect(screen.getAllByText(zh['status.completed']).length).toBeGreaterThan(0)
  })

  it('breaks a settled tie on start order so map iteration never decides it', () => {
    render(<JobListAction {...props([
      job({ id: 'bash-2' as JobView['id'], label: 'second', status: 'completed', startedAt: 1_700_000_000_000 + 10, finishedAt: 1_700_000_000_000 + 100 }),
      job({ id: 'bash-1' as JobView['id'], label: 'first', status: 'completed', startedAt: 1_700_000_000_000, finishedAt: 1_700_000_000_000 + 100 }),
    ])} />)
    openList()
    expect(within(screen.getByRole('list')).getAllByRole('listitem').map(row => row.querySelector('[title]')?.getAttribute('title')).filter(title => title !== undefined))
      .toEqual(['first', 'second'])
  })

  it('retains the producer detail alongside the lifecycle word', () => {
    render(<JobListAction {...props([
      job({ status: 'killed', detail: 'signal: SIGTERM', finishedAt: 1_700_000_000_000 + 2_000 }),
    ])} />)
    openList()
    expect(within(screen.getByRole('list')).getByText('signal: SIGTERM')).toBeDefined()
  })

  it('renders settled status words and every lifecycle indicator', () => {
    render(<JobListAction {...props([
      job({ id: 'bash-1' as JobView['id'], label: 'a', status: 'running' }),
      job({ id: 'bash-2' as JobView['id'], label: 'b', status: 'stopping' }),
      job({ id: 'bash-3' as JobView['id'], label: 'c', status: 'completed', finishedAt: 1_700_000_000_000 }),
      job({ id: 'bash-4' as JobView['id'], label: 'd', status: 'killed', finishedAt: 1_700_000_000_000 }),
      job({ id: 'bash-5' as JobView['id'], label: 'e', status: 'failed', finishedAt: 1_700_000_000_000 }),
    ])} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['section.settledCount'].replace('{count}', '3') }))
    for (const word of ['已完成', '已取消', '已失败']) {
      expect(within(screen.getByRole('list')).getByText(word)).toBeDefined()
    }
    expect([...screen.getByRole('list').querySelectorAll('li [data-state]')].map(node => node.getAttribute('data-state')))
      .toEqual(['ongoing', 'warning', 'done', 'warning', 'error'])
  })
})

describe('JobListAction observation', () => {
  it('copies the current retained output without replacing the task label copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const view: ObservedJob = {
      jobId: 'bash-1' as JobView['id'],
      text: '编译中…\nwarning: retained tail\n',
      gapBefore: true,
      streaming: true,
    }
    render(<JobListAction {...props([outputJob()], undefined, { 'bash-1': view })} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    expect(writeText).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制当前保留输出' })) })
    expect(writeText).toHaveBeenNthCalledWith(1, '编译中…\nwarning: retained tail\n')
    expect(screen.getByText(zh['output.gap'])).toBeDefined()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh['terminal.copy'] })) })
    expect(writeText).toHaveBeenNthCalledWith(2, 'pnpm run build')
  })

  it('disables retained-output copy until output arrives while keeping the label copy available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const view: ObservedJob = {
      jobId: 'bash-1' as JobView['id'],
      text: '',
      gapBefore: false,
      streaming: true,
    }
    const rendered = render(<JobListAction {...props([job()], undefined, { 'bash-1': view })} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    const copy = screen.getByRole('button', { name: '复制当前保留输出' })
    expect(copy.hasAttribute('disabled')).toBe(true)
    fireEvent.click(copy)
    expect(writeText).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh['terminal.copy'] })) })
    expect(writeText).toHaveBeenCalledWith('pnpm run build')

    rendered.rerender(<JobListAction {...props([outputJob()], undefined, { 'bash-1': { ...view, text: 'ready\n' } })} />)
    expect(screen.getByRole('button', { name: '复制当前保留输出' }).hasAttribute('disabled')).toBe(false)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制当前保留输出' })) })
    expect(writeText).toHaveBeenLastCalledWith('ready\n')
  })

  it.each([
    [zh, '复制当前保留输出', '复制任务标签'],
    [en, 'Copy current retained output', 'Copy task label'],
  ] as const)('names output and label copy as separate localized actions', (dictionary, outputCopy, labelCopy) => {
    const view: ObservedJob = {
      jobId: 'bash-1' as JobView['id'],
      text: 'ready\n',
      gapBefore: false,
      streaming: false,
    }
    render(<JobListAction {...props([outputJob()], undefined, { 'bash-1': view })} t={makeTranslate(dictionary)} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: dictionary['row.expandAria'].replace('{label}', 'pnpm run build') }))
    expect(screen.getByRole('button', { name: outputCopy })).toBeDefined()
    expect(screen.getByRole('button', { name: labelCopy })).toBeDefined()
  })

  it.each([
    [zh, '复制当前保留输出', '已复制当前保留输出'],
    [en, 'Copy current retained output', 'Current retained output copied'],
  ] as const)('acknowledges a successful retained-output copy without changing the action name', async (dictionary, action, copied) => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    const view: ObservedJob = { jobId: 'bash-1' as JobView['id'], text: 'ready\n', gapBefore: false, streaming: true }
    render(<JobListAction {...props([outputJob()], undefined, { 'bash-1': view })} t={makeTranslate(dictionary)} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: dictionary['row.expandAria'].replace('{label}', 'pnpm run build') }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: action })) })
    expect(screen.getByRole('button', { name: action }).textContent).toBe(copied)
  })

  it.each([
    [zh, '复制当前保留输出', '复制失败，请选择输出文本后手动复制'],
    [en, 'Copy current retained output', 'Copy failed. Select the output text and copy it manually.'],
  ] as const)('reports a refused output copy without hiding retained text or claiming success', async (dictionary, action, failed) => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('clipboard denied')) } })
    const view: ObservedJob = { jobId: 'bash-1' as JobView['id'], text: 'still readable\n', gapBefore: true, streaming: false }
    render(<JobListAction {...props([outputJob()], undefined, { 'bash-1': view })} t={makeTranslate(dictionary)} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: dictionary['row.expandAria'].replace('{label}', 'pnpm run build') }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: action })) })
    expect(screen.getByRole('button', { name: action }).textContent).toBe(failed)
    expect(screen.getByText('still readable')).toBeDefined()
    expect(screen.getByText(dictionary['output.gap'])).toBeDefined()
  })

  it('marks killed rows, renders every output line unfolded, and copies the command', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const lines = Array.from({ length: 24 }, (_value, index) => `line ${index + 1}`).join('\n')
    const view: ObservedJob = {
      jobId: 'bash-1' as JobView['id'],
      text: lines,
      gapBefore: false,
      streaming: false,
    }
    render(<JobListAction {...props(
      [outputJob({ status: 'killed', finishedAt: 1_700_000_001_000 })],
      undefined,
      { 'bash-1': view },
    )} />)
    openList()
    expect(screen.getByText(zh['status.killed'])).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    // The panel scrolls instead of folding: every line renders, no fold control.
    expect(screen.getByText('line 1')).toBeDefined()
    expect(screen.getByText('line 24')).toBeDefined()
    expect(screen.queryByRole('button', { name: zh['terminal.expandAria'].replace('{n}', '8') })).toBeNull()
    // The panel draws no state dot or label of its own — the row carries it.
    expect(screen.queryByText(zh['terminal.done'])).toBeNull()
    // The copy control carries the command, not the output.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh['terminal.copy'] })) })
    expect(writeText).toHaveBeenCalledWith('pnpm run build')
  })

  it('anchors the portaled list in viewport coordinates and follows resize and ancestor scroll', () => {
    vi.stubGlobal('innerWidth', 700)
    vi.stubGlobal('innerHeight', 600)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(440)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120)
    const { container } = render(<JobListAction {...props([outputJob()])} />)
    const trigger = screen.getByRole('button', { name: '1 个后台任务' })
    const anchor = vi.spyOn(trigger.parentElement!, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(344, 40, 180, 28))
    fireEvent.click(trigger)
    const list = screen.getByRole('list', { name: zh['list.aria'] })
    const menu = list.closest<HTMLElement>('[data-menu-material]')
    expect(menu?.parentElement).toBe(document.body)
    expect(container.contains(list)).toBe(false)
    expect(menu?.style.left).toBe('248px')
    expect(menu?.style.top).toBe('73px')

    vi.stubGlobal('innerWidth', 900)
    fireEvent(window, new Event('resize'))
    expect(menu?.style.left).toBe('344px')
    anchor.mockReturnValue(new DOMRect(80, 110, 180, 28))
    fireEvent.scroll(container)
    expect(menu?.style.left).toBe('80px')
    expect(menu?.style.top).toBe('143px')
  })

  it('keeps a near-edge anchored list inside both viewport margins', () => {
    vi.stubGlobal('innerWidth', 700)
    vi.stubGlobal('innerHeight', 600)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120)
    render(<JobListAction {...props([outputJob()])} />)
    const trigger = screen.getByRole('button', { name: '1 个后台任务' })
    vi.spyOn(trigger.parentElement!, 'getBoundingClientRect').mockReturnValue(new DOMRect(4, 540, 180, 28))
    fireEvent.click(trigger)
    const menu = screen.getByRole('list', { name: zh['list.aria'] })
      .closest<HTMLElement>('[data-menu-material]')
    expect(menu?.style.left).toBe('12px')
    expect(menu?.style.top).toBe('468px')
  })

  it('keeps portaled controls interactive and releases observation on dismissal and unmount', () => {
    const stop = vi.fn()
    const observe = vi.fn(() => stop)
    const { container, unmount } = render(<JobListAction {...props([outputJob()], observe)} />)
    const trigger = screen.getByRole('button', { name: '1 个后台任务' })
    trigger.focus()
    fireEvent.click(trigger)
    const list = screen.getByRole('list', { name: zh['list.aria'] })
    expect(container.contains(list)).toBe(false)
    const row = screen.getByRole('button', {
      name: zh['row.expandAria'].replace('{label}', 'pnpm run build'),
    })
    fireEvent.pointerDown(row)
    fireEvent.click(row)
    expect(screen.getByRole('list', { name: zh['list.aria'] })).toBe(list)
    expect(observe).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
    const kill = screen.getByTitle(zh['kill.stop'].replace('{label}', 'pnpm run build'))
    fireEvent.pointerDown(kill)
    fireEvent.click(kill)
    expect(kill.getAttribute('data-kill-state')).toBe('armed')
    expect(screen.getByRole('list', { name: zh['list.aria'] })).toBe(list)

    row.focus()
    fireEvent.keyDown(row, { key: 'Escape' })
    expect(screen.queryByRole('list', { name: zh['list.aria'] })).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(stop).toHaveBeenCalledTimes(1)
    fireEvent.click(trigger)
    expect(observe).toHaveBeenCalledTimes(2)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('list', { name: zh['list.aria'] })).toBeNull()
    expect(stop).toHaveBeenCalledTimes(2)
    fireEvent.click(trigger)
    expect(observe).toHaveBeenCalledTimes(3)
    const reopened = screen.getByRole('list', { name: zh['list.aria'] })
    unmount()
    expect(document.body.contains(reopened)).toBe(false)
    expect(stop).toHaveBeenCalledTimes(3)
  })

  it('ignores other keys while open and closes once the roster empties', () => {
    const settledPair = [
      outputJob({ id: 'bash-1' as JobView['id'], status: 'completed', finishedAt: 2 }),
      outputJob({ id: 'bash-2' as JobView['id'], status: 'completed', finishedAt: 3 }),
    ]
    const { rerender } = render(<JobListAction {...props(settledPair)} />)
    expect(screen.getByRole('button', { name: '2 个后台任务' })).toBeDefined()
    openList()
    const list = screen.getByRole('list', { name: zh['list.aria'] })
    fireEvent.keyDown(list, { key: 'a' })
    expect(screen.getByRole('list', { name: zh['list.aria'] })).toBeDefined()
    // The roster emptying unmounts the control entirely; the open flag resets first.
    rerender(<JobListAction {...props([])} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('starts observing on expand with the session identity, renders the live text, and stops on collapse', () => {
    const stop = vi.fn()
    const observe = vi.fn(() => stop)
    const view: ObservedJob = {
      jobId: 'bash-1' as JobView['id'],
      text: 'compiling…\n',
      gapBefore: false,
      streaming: true,
    }
    render(<JobListAction {...props([outputJob()], observe, { 'bash-1': view })} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    expect(observe).toHaveBeenCalledWith(SESSION, 'bash-1')
    expect(screen.getByText('compiling…')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: zh['row.collapseAria'].replace('{label}', 'pnpm run build') }))
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('renders a running panel with the prompt alone for a live row whose output has not arrived', () => {
    const view: ObservedJob = {
      jobId: 'bash-1' as JobView['id'],
      text: '',
      gapBefore: false,
      streaming: true,
    }
    render(<JobListAction {...props([job()], undefined, { 'bash-1': view })} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    expect(screen.getByRole('list', { name: zh['list.aria'] }).querySelector('[data-running]')).not.toBeNull()
    expect(screen.queryByText(zh['terminal.noOutput'])).toBeNull()
  })

  it('surfaces retention gaps and stream failures above the panel', () => {
    const view: ObservedJob = {
      jobId: 'bash-1' as JobView['id'],
      text: 'tail only',
      gapBefore: true,
      streaming: false,
      error: 'connection lost',
    }
    render(<JobListAction {...props([outputJob()], undefined, { 'bash-1': view })} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    expect(screen.getByText(zh['output.gap'])).toBeDefined()
    expect(screen.getByText('实时输出流中断：connection lost')).toBeDefined()
  })

  it('bridges Tab between the trigger and the portaled list and closes on Escape', () => {
    render(<JobListAction {...props([job()])} />)
    const trigger = screen.getAllByRole('button')[0]!
    fireEvent.keyDown(trigger, { key: 'Tab' })
    openList()
    const [first, last] = within(screen.getByRole('list', { name: zh['list.aria'] })).getAllByRole('button')
    trigger.focus()
    // Shift+Tab from the trigger leaves toward the controls before it.
    expect(fireEvent.keyDown(trigger, { key: 'Tab', shiftKey: true })).toBe(true)
    expect(document.activeElement).toBe(trigger)
    // Tab from the trigger enters the list.
    expect(fireEvent.keyDown(trigger, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(first)
    // Inside the list Tab stays the browser's until an end is reached.
    expect(fireEvent.keyDown(first!, { key: 'Tab' })).toBe(true)
    // Tab off the last control resumes from the trigger's place in the page.
    expect(fireEvent.keyDown(last!, { key: 'Tab' })).toBe(true)
    expect(document.activeElement).toBe(trigger)
    // Shift+Tab off the first control returns to the trigger itself.
    first!.focus()
    expect(fireEvent.keyDown(first!, { key: 'Tab', shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(trigger)
    first!.focus()
    fireEvent.keyDown(first!, { key: 'Escape' })
    expect(screen.queryByRole('list', { name: zh['list.aria'] })).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('stops observation when the popover closes via Escape', () => {
    const stop = vi.fn()
    render(<JobListAction {...props([outputJob()], () => stop)} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    fireEvent.keyDown(screen.getByRole('list', { name: zh['list.aria'] }), { key: 'Escape' })
    expect(stop).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('list', { name: zh['list.aria'] })).toBeNull()
  })

  it('folds an expanded panel whose row left the roster', () => {
    const stop = vi.fn()
    // One stable observe identity across renders, as the inject face provides.
    const observe = () => stop
    const { rerender } = render(<JobListAction {...props([outputJob()], observe)} />)
    openList()
    fireEvent.click(screen.getByRole('button', { name: zh['row.expandAria'].replace('{label}', 'pnpm run build') }))
    rerender(<JobListAction {...props([outputJob({ id: 'bash-2' as JobView['id'], label: 'other' })], observe)} />)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: zh['row.collapseAria'].replace('{label}', 'other') })).toBeNull()
  })
})

describe('JobListAction human kill', () => {
  const stopTitle = (label: string): string => zh['kill.stop'].replace('{label}', label)

  it('offers the stop control only on running rows', () => {
    render(<JobListAction {...props([
      job(),
      job({ id: 'bash-2' as JobView['id'], label: 'done', status: 'completed', finishedAt: 1_700_000_100_000 }),
    ])} />)
    openList()
    expect(screen.getByTitle(stopTitle('pnpm run build'))).toBeDefined()
    expect(screen.queryByTitle(stopTitle('done'))).toBeNull()
  })

  it('arms on the first press and kills on the confirming press', async () => {
    const killJob = vi.fn(async () => true)
    render(<JobListAction {...props([job()], undefined, {}, killJob)} />)
    openList()
    const stop = screen.getByTitle(stopTitle('pnpm run build'))
    fireEvent.click(stop)
    expect(killJob).not.toHaveBeenCalled()
    expect(stop.getAttribute('data-kill-state')).toBe('armed')
    expect(screen.getByTitle(zh['kill.confirm'])).toBe(stop)
    // The armed step is legible without hover: the button carries the label.
    expect(stop.textContent).toBe(zh['kill.confirmAction'])
    await act(async () => { fireEvent.click(stop) })
    expect(killJob).toHaveBeenCalledWith(SESSION, 'bash-1')
    // An admitted kill stays pending: the unary response and the jobs frames
    // have no cross-carrier ordering, so only the authoritative frame (the row
    // leaving the killable set) releases the control — never the response.
    expect(stop.getAttribute('data-kill-state')).toBe('pending')
    expect(stop.hasAttribute('disabled')).toBe(true)
  })

  it('an armed press disarms after the confirmation window', () => {
    vi.useFakeTimers()
    const killJob = vi.fn(async () => true)
    render(<JobListAction {...props([job()], undefined, {}, killJob)} />)
    openList()
    const stop = screen.getByTitle(stopTitle('pnpm run build'))
    fireEvent.click(stop)
    expect(stop.getAttribute('data-kill-state')).toBe('armed')
    act(() => { vi.advanceTimersByTime(3_000) })
    expect(stop.getAttribute('data-kill-state')).toBe('idle')
    expect(killJob).not.toHaveBeenCalled()
  })

  it('a rejected kill shows its hint and then resets', async () => {
    // Fake timers from the start so the failed-hint reset arms on the fake clock.
    vi.useFakeTimers()
    const killJob = vi.fn(async () => false)
    render(<JobListAction {...props([job()], undefined, {}, killJob)} />)
    openList()
    const stop = screen.getByTitle(stopTitle('pnpm run build'))
    fireEvent.click(stop)
    await act(async () => { fireEvent.click(stop) })
    expect(stop.getAttribute('data-kill-state')).toBe('failed')
    expect(screen.getByTitle(zh['kill.failed'])).toBe(stop)
    act(() => { vi.advanceTimersByTime(4_000) })
    expect(stop.getAttribute('data-kill-state')).toBe('idle')
  })

  it('arming a second row disarms the first', () => {
    render(<JobListAction {...props([
      job(),
      job({ id: 'bash-2' as JobView['id'], label: 'pnpm run watch' }),
    ])} />)
    openList()
    const first = screen.getByTitle(stopTitle('pnpm run build'))
    fireEvent.click(first)
    expect(first.getAttribute('data-kill-state')).toBe('armed')
    const second = screen.getByTitle(stopTitle('pnpm run watch'))
    fireEvent.click(second)
    expect(second.getAttribute('data-kill-state')).toBe('armed')
    expect(first.getAttribute('data-kill-state')).toBe('idle')
  })

  it('a kill resolving after another row armed leaves the newer phase alone', async () => {
    let resolveKill!: (ok: boolean) => void
    const killJob = vi.fn(() => new Promise<boolean>((resolve) => { resolveKill = resolve }))
    render(<JobListAction {...props([
      job(),
      job({ id: 'bash-2' as JobView['id'], label: 'pnpm run watch' }),
    ], undefined, {}, killJob)} />)
    openList()
    const first = screen.getByTitle(stopTitle('pnpm run build'))
    fireEvent.click(first)
    fireEvent.click(first)
    expect(killJob).toHaveBeenCalledTimes(1)
    // While the first kill is in flight, the user arms the second row; the
    // late resolution must not clobber that newer phase.
    const second = screen.getByTitle(stopTitle('pnpm run watch'))
    fireEvent.click(second)
    expect(second.getAttribute('data-kill-state')).toBe('armed')
    await act(async () => { resolveKill(false) })
    expect(second.getAttribute('data-kill-state')).toBe('armed')
    expect(first.getAttribute('data-kill-state')).toBe('idle')
  })

  it('clears an armed phase whose row stopped being killable', () => {
    const { rerender } = render(<JobListAction {...props([job()])} />)
    openList()
    const stop = screen.getByTitle(stopTitle('pnpm run build'))
    fireEvent.click(stop)
    expect(stop.getAttribute('data-kill-state')).toBe('armed')
    rerender(<JobListAction {...props([job({ status: 'stopping' })])} />)
    // The stopping row offers no kill control any more, and the stale phase is gone.
    expect(screen.queryByTitle(stopTitle('pnpm run build'))).toBeNull()
    expect(document.querySelector('[data-kill-state]')).toBeNull()
  })
})
