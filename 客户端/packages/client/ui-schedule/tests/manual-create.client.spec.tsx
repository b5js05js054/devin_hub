// @vitest-environment jsdom
/** Manual creation has no model call and preserves explicit workspace and destination intent. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { ManualTaskForm, type ManualTaskInjected } from '../src/client/ManualTaskForm.tsx'
import { en } from '../src/client/task-manager-locales.ts'

afterEach(cleanup)
it('submits a task in the chosen workspace without opening a model session', async () => {
  const create = vi.fn<NonNullable<ManualTaskInjected['onCreate']>>(async request => ({ ok: true, value: {
    id: brandString<ScheduleId>('manual-task'), sessionId: SessionId('manual-session'), kind: 'after', status: 'active',
    title: request.title, prompt: request.prompt, target: request.target, afterSeconds: 3600, scheduledAt: '2026-10-01T09:00:00.000Z',
  } }))
  render(<ManualTaskForm t={makeTranslate(en)} workspaces={[{ id: brandString<WorkspaceId>('work'), title: 'Project' }]} sessions={[]}
    onCreate={create} onClose={() => {}} />)
  fireEvent.change(screen.getByLabelText(en['detail.name']), { target: { value: 'Release' } })
  fireEvent.change(screen.getByLabelText(en['detail.instruction']), { target: { value: 'Check release' } })
  fireEvent.click(screen.getByRole('button', { name: en['manual.create'] }))
  await waitFor(() =>{  expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Release', prompt: 'Check release',
    target: { kind: 'new_once', workspaceId: 'work' } })) })
})
