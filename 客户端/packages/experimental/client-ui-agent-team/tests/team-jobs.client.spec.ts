// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { IJobs, JobsSnapshot, JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply, inject } from '../src/client/index.ts'

const header = 'conversation.session.header.actions'

async function bench(language: 'en' | 'zh') {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  locale.setLocale(language)
  runtime.ctx.provide('uiWorkspace', { openSession: vi.fn() } as never)
  const lead = await runtime.sessions.add({ id: 'lead' })
  const worker = await runtime.sessions.add({ id: 'worker', summary: { parentId: lead, origin: 'subagent' } })
  const expert = await runtime.sessions.add({ id: 'reviewer' })
  const session = runtime.sessions.retainFor(runtime.ctx, worker)
  await session.ready
  runtime.sessions.list.update((draft) => {
    draft.projectionsBySession = {
      ...draft.projectionsBySession,
      [lead]: {
        state: 'ready', error: null,
        values: {
          agentTeam: { members: [{ id: lead, name: 'lead', role: 'lead', phase: 'active' }], tasks: [] },
          subagentCatalog: [{ id: expert, label: 'Review history', mode: 'one-shot', createdAt: 1 }],
        },
      },
    }
  })
  await runtime.declare({ [header]: { kind: 'list', scope: 'session' } })
  await runtime.mount({ inject, apply })
  runtime.renderSlot(header, {}, { session })
  const state = createSnapshotStore<JobsSnapshot>({ rows: {}, observed: {} })
  const release = vi.fn()
  const watchRows = vi.fn((_id: SessionId) => release)
  const addJobs = () => runtime.mount((ctx) => {
    ctx.provide('jobs', { state, watchRows, observe: vi.fn(), kill: vi.fn() } satisfies IJobs)
  })
  return { lead, worker, state, addJobs, release, watchRows }
}

function job(id: string, label: string, extra: Partial<JobView> = {}): JobView {
  return {
    id: id as JobView['id'], kind: 'bash', label, status: 'running', startedAt: 1,
    output: { total: 0, earliest: 0 }, ...extra,
  }
}

describe('Team panel job roster', () => {
  it('keeps the Team panel open as the optional jobs service arrives and leaves', async () => {
    const b = await bench('en')
    fireEvent.click(screen.getByRole('button', { name: 'Agent Team' }))
    const panel = within(screen.getByRole('dialog', { name: 'Agent Team' }))
    expect(panel.getByText('No shared tasks yet. Create them through the conversation.')).toBeTruthy()
    expect(panel.queryByRole('heading', { name: /Background jobs/ })).toBeNull()
    const provider = await b.addJobs()
    expect(b.watchRows.mock.calls).toEqual([[b.worker]])
    expect(panel.getByText('No background jobs to show for this chat.')).toBeTruthy()
    await provider.dispose()
    expect(b.release).toHaveBeenCalledOnce()
    expect(panel.queryByText('No background jobs to show for this chat.')).toBeNull()
    expect(panel.queryByRole('heading', { name: /Background jobs/ })).toBeNull()
    expect(panel.getByText('No shared tasks yet. Create them through the conversation.')).toBeTruthy()
  })

  it('shows the member’s visible jobs beside the Lead’s roster and history', async () => {
    const b = await bench('zh')
    await b.addJobs()
    const owned = job('expert-1', 'Check glossary', { owner: b.worker, kind: 'expert', progress: '2/3' })
    const shared = job('bash-1', 'Check dependencies', { status: 'completed' })
    const privateRow = job('bash-2', 'Private Lead job', { owner: b.lead })
    act(() => { b.state.set({ rows: { [b.lead]: [privateRow, shared], [b.worker]: [owned, shared] }, observed: {} }) })
    expect(b.watchRows).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '智能体团队' }))
    const panel = within(screen.getByRole('dialog'))
    expect(panel.getByText('成员、子智能体和共享任务来自本团队的 Lead 会话。')).toBeTruthy()
    const jobs = within(panel.getByRole('list', { name: '后台作业' }))
    const [workerJob, publicJob] = jobs.getAllByRole('listitem').map(row => within(row))
    expect(workerJob!.getByText('当前会话')).toBeTruthy()
    expect(workerJob!.getByText('来源：expert')).toBeTruthy()
    expect(jobs.getAllByRole('listitem')[0]!.textContent).toContain('来源：expert 当前会话')
    expect(workerJob!.getByText('运行中')).toBeTruthy()
    expect(workerJob!.getByText('2/3')).toBeTruthy()
    expect(publicJob!.getByText('公共作业（无归属会话）')).toBeTruthy()
    expect(publicJob!.getByText('已完成')).toBeTruthy()
    expect(panel.queryByText('Private Lead job')).toBeNull()
    expect(panel.getByRole('button', { name: /Review history/ })).toBeTruthy()
    expect(jobs.queryByRole('button')).toBeNull()

    act(() => { b.state.set({ rows: { [b.worker]: [{ ...owned, status: 'stopping' }] }, observed: {} }) })
    expect(jobs.getByText('正在停止')).toBeTruthy()
    const settled = job('expert-1', 'Check glossary', { owner: b.worker, kind: 'expert', status: 'killed', detail: 'Review withdrawn' })
    act(() => { b.state.set({ rows: { [b.worker]: [settled] }, observed: {} }) })
    expect(jobs.getByText('已取消')).toBeTruthy()
    expect(jobs.getByText('Review withdrawn')).toBeTruthy()
    expect(jobs.queryByText('2/3')).toBeNull()
    expect(panel.getByText('暂无共享任务，可以通过对话创建')).toBeTruthy()
    expect(panel.getByRole('button', { name: /Review history.*未运行/ })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(b.watchRows.mock.calls).toEqual([[b.worker]])
    expect(b.release).toHaveBeenCalledOnce()
  })
})
