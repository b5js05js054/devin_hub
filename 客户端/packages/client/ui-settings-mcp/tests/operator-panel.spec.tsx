// @vitest-environment jsdom
/** The settings form requires a preview and a separate click to send its exact text. */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Templates, type TemplateActions } from '../src/client/Operations.tsx'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import { expect, it, vi } from 'vitest'

it('adds the preview only after the user selects a conversation and confirms', async () => {
  const send = vi.fn<TemplateActions['add']>(async () => undefined)
  render(<Templates generation={1} revision={0} sessions={[{ id: 's' as SessionId, title: 'Current chat' }]} t={key => key}
    list={async () => [{ name: 'review', arguments: [{ name: 'topic', required: true }] }]}
    preview={async (_gen, _name, args) => ({ id: 'preview1', text: 'Reviewed ' + args.topic })} add={send} />)
  fireEvent.click(screen.getByText('listTemplates'))
  await screen.findByRole('option', { name: 'review' })
  fireEvent.change(screen.getByLabelText('template'), { target: { value: 'review' } })
  fireEvent.change(screen.getByLabelText('topic'), { target: { value: 'message' } })
  fireEvent.click(screen.getByText('preview'))
  await screen.findByText('Reviewed message')
  expect(send).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('destination'), { target: { value: 's' } })
  fireEvent.click(screen.getByText('add'))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0]?.slice(0, 3)).toEqual([1, 'preview1', 's'])
})
