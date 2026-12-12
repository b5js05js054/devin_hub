// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { IJobs, JobsSnapshot, JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamTaskId } from '@deepseek-ai/dsh-experimental-agent-team/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { registerAgentTeamUi as apply, inject } from '../src/client/mount.ts'
import { createElement } from 'react'
import { apply as applyResources, inject as resourcesInject } from '../../../client/resources/src/client/index.ts'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '../../../client/ui-subagent/src/types.ts'
import type { ExpertIdentitySnapshot } from '../../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/lib/agent-identity.js'

const header = 'conversation.session.header.actions'
const information = 'conversation.session.panel.section'

async function bench(language: 'en' | 'zh') {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  locale.setLocale(language)
  runtime.ctx.provide('uiWorkspace', { openSession: vi.fn() } as never)
  runtime.ctx.provide('remote', { agentTeams: { setEnabled: vi.fn(async () => ({ ok: true, value: undefined })) } } as never)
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
  await runtime.declare({ [header]: { kind: 'list', scope: 'session' }, [information]: { kind: 'list', scope: 'session' } })
  const plugin = await runtime.mount({ inject, apply })
  runtime.renderSlot(header, {}, { session })
  const state = createSnapshotStore<JobsSnapshot>({ rows: {}, observed: {} })
  const release = vi.fn()
  const watchRows = vi.fn((_id: SessionId) => release)
  const addJobs = () => runtime.mount((ctx) => {
    ctx.provide('jobs', { state, watchRows, observe: vi.fn(), kill: vi.fn() } satisfies IJobs)
  })
  return { runtime, session, plugin, lead, worker, expert, state, addJobs, release, watchRows }
}

function job(id: string, label: string, extra: Partial<JobView> = {}): JobView {
  return {
    id: id as JobView['id'], kind: 'bash', label, status: 'running', startedAt: 1,
    output: { total: 0, earliest: 0 }, ...extra,
  }
}

function IdentityAnnotation({ parentSessionId, childSessionId, jobId, useResource, t }: FactoryComponentPropsOf<'delegation.identity'>) {
  const resource = useResource<'expert-identity'>(`dsh-resource://expert-identity/parent/${parentSessionId}`)
  const entry = resource.status === 'live' ? resource.value?.entries.find(row => childSessionId === undefined ? row.jobId === jobId : row.childId === childSessionId) : undefined
  return createElement('span', {}, entry === undefined ? t('unknown') : `${entry.name} · ${entry.source}/${entry.file}`)
}

describe('Team panel job roster', () => {
  it('contributes live shared tasks and projection failures from the bound Team', async () => {
    const b = await bench('en')
    const { view: panel } = b.runtime.renderSlot(information, {}, { session: b.session })
    expect(await panel.findByText('No shared tasks yet. Create them through the conversation.')).toBeTruthy()
    act(() => {
      b.runtime.sessions.list.update(draft => {
        const entry = draft.projectionsBySession[b.lead]
        const team = entry?.values.agentTeam
        if (entry === undefined || team === undefined) throw new Error('Fixture Team projection is missing')
        draft.projectionsBySession = {
          ...draft.projectionsBySession,
          [b.lead]: { ...entry, values: { ...entry.values, agentTeam: { ...team, tasks: [{
            id: 'task-1' as TeamTaskId, revision: 1, subject: 'Verify the update', description: 'Run the focused checks',
            status: 'in_progress', ownerName: 'lead', blockedBy: [], ready: false, writeScopes: [], writeScopeWarnings: [],
          }] } } },
        }
      })
    })
    expect(await panel.findByText('Verify the update')).toBeTruthy()
    expect(panel.getByText('In progress')).toBeTruthy()
    act(() => {
      b.runtime.sessions.list.update(draft => {
        const entry = draft.projectionsBySession[b.lead]
        const team = entry?.values.agentTeam
        if (entry === undefined || team === undefined) throw new Error('Fixture Team projection is missing')
        draft.projectionsBySession = {
          ...draft.projectionsBySession,
          [b.lead]: { ...entry, values: { ...entry.values, agentTeam: { ...team, failure: 'Unknown task state' } } },
        }
      })
    })
    expect((await panel.findByRole('alert')).textContent).toContain('Unknown task state')
    expect(panel.getByText('Verify the update')).toBeTruthy()
    await b.plugin.dispose()
    expect(panel.queryByText('Verify the update')).toBeNull()
  })

  it('renders optional resource annotations without adding children to the member roster and removes them on disposal', async () => {
    const b = await bench('en')
    await b.addJobs()
    const owned = job('batch', 'Expert batch', { owner: b.worker, kind: 'expert' })
    act(() => { b.state.set({ rows: { [b.worker]: [owned] }, observed: {} }) })
    fireEvent.click(screen.getByRole('button', { name: 'Agent Team' }))
    const panel = within(screen.getByRole('dialog'))
    expect(panel.queryByText('Identity unknown')).toBeNull()
    expect(panel.getByRole('heading', { name: 'Members' })).toBeTruthy()
    await b.runtime.mount({ inject: resourcesInject, apply: applyResources })
    const annotations = await b.runtime.mount({ inject: ['slots', 'locale', 'resources'], apply(ctx) {
      ctx.effect(() => ctx.locale.register('delegation-identity', {
        en: { loading: 'Loading identity', failed: 'Identity unavailable', unknown: 'Identity unknown', unnamed: 'Unnamed expert' },
        zh: { loading: '正在读取身份', failed: '身份暂不可用', unknown: '身份未知', unnamed: '未命名专家' },
      }))
      ctx.effect(() => ctx.resources.register({ protocol: 'expert-identity', async *open(address) {
        const value: ExpertIdentitySnapshot = { entries: address.endsWith('/worker') ? [] : [{ parentId: b.lead, childId: b.expert, name: 'Reviewer', title: null, source: 'source-a', file: 'review.md' }] }
        yield { ok: true, value }
      } }))
      ctx.effect(() => ctx.slots.registerFactory({ name: 'delegation.identity', scope: 'session', locale: 'delegation-identity' }, IdentityAnnotation))
    } })
    await waitFor(() => { expect(panel.getByText('Reviewer · source-a/review.md')).toBeTruthy() })
    expect(panel.getByText('Identity unknown')).toBeTruthy()
    expect(panel.getByRole('heading', { name: 'Members' })).toBeTruthy()
    await annotations.dispose()
    expect(panel.queryByText('Reviewer · source-a/review.md')).toBeNull()
    expect(panel.queryByText('Identity unknown')).toBeNull()
    expect(panel.getByRole('button', { name: /Review history/ })).toBeTruthy()
  })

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
