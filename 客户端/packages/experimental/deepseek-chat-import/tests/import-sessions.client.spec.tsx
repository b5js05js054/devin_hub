// @vitest-environment jsdom
/** Import is an explicit owner gesture and preserves a failed upload's draft. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { ImportSessions, type ImportSessionsProps } from '../src/client/ImportSessions.tsx'
import { en } from '../src/client/locales.ts'
afterEach(cleanup)
it('shows no import action to a non-owner', () => {
  render(<ImportSessions t={makeTranslate(en)} allowed={false} workspaces={[]} upload={vi.fn()} limits={vi.fn()} refresh={vi.fn()} />)
  expect(screen.queryByRole('button')).toBeNull()
})
it('imports only on submission and refreshes persisted Sessions after the outcome', async () => {
  const upload = vi.fn<ImportSessionsProps['upload']>(async (_file, workspaceId) => ({
    ok: true, value: { workspaceId, workspacePath: '/workspace', conversationCount: 1,
      sessionIds: ['stored'], skipped: [], omittedByLimit: 0 },
  }))
  const refresh = vi.fn(async () => {})
  render(<ImportSessions t={makeTranslate(en)} allowed workspaces={[{ id: 'work', title: 'Project' }]} upload={upload}
    limits={async () => 100} refresh={refresh} />)
  fireEvent.click(screen.getByRole('button', { name: en.action }))
  fireEvent.change(screen.getByLabelText(en.file), { target: { files: [new File(['zip'], 'deepseek_data.zip')] } })
  expect(upload).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  await waitFor(() =>{  expect(screen.getByText('1')).toBeDefined() })
  expect(refresh).toHaveBeenCalledOnce()
})
