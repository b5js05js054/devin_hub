// @vitest-environment jsdom
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { ReviewArtifact } from '../src/client/review-feedback.ts'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { ReviewFeedback, type ReviewFeedbackProps } from '../src/client/ReviewFeedback.tsx'
import { createFeedbackStore } from '../src/client/feedback-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

it('keeps a failed review draft and clears only after Host acceptance', async () => {
  const store = createFeedbackStore().create()
  const source = { kind: 'plan' as const, sessionId: SessionId('origin'), callId: ToolCallId('plan-1'), address: 'dsh-resource://plan/origin/plan-1', title: 'Ship feature' }
  let accept: (() => void) | undefined
  const sendFeedback = vi.fn<ReviewFeedbackProps['sendFeedback']>()
    .mockRejectedValueOnce(new Error('image capability unavailable'))
    .mockImplementationOnce(() => new Promise(resolve => { accept = resolve }))
  const props = {
    artifact: source, sessionId: source.sessionId, sendFeedback, t: makeTranslate(en),
    useStore: <T,>(select: (state: ReturnType<typeof store.getSnapshot>) => T) => select(useSyncExternalStore(store.subscribe, store.getSnapshot)),
    actions: store.actions, useSession: () => false, useSessions: () => undefined,
  } as ReviewFeedbackProps
  const view = render(<ReviewFeedback {...props} />)
  const draft = screen.getByRole('textbox', { name: 'Review comment' }) as HTMLTextAreaElement
  fireEvent.change(draft, { target: { value: 'Fix the clipped label' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Artifact location or identifier' }), { target: { value: 'Heading 2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }))
  await screen.findByText(/image capability unavailable/)
  expect(draft.value).toBe('Fix the clipped label')
  expect(screen.getByText(/origin/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Retry feedback' }))
  expect(draft.value).toBe('Fix the clipped label')
  expect(draft.disabled).toBe(true)
  await act(async () => { accept?.() })
  expect(draft.value).toBe('')
  expect(screen.getByText('Feedback accepted by the Session')).toBeTruthy()
  view.unmount()
  render(<ReviewFeedback {...props} />)
  expect((screen.getByRole('textbox', { name: 'Review comment' }) as HTMLTextAreaElement).value).toBe('')
})

it('preserves separate drafts for separate artifacts across remounts', () => {
  const store = createFeedbackStore().create()
  const props = {
    artifact: { kind: 'plan', sessionId: SessionId('origin'), callId: ToolCallId('one'), address: 'dsh-resource://plan/origin/one', title: 'One' },
    sessionId: SessionId('origin'), sendFeedback: vi.fn(), t: makeTranslate(en),
    useStore: <T,>(select: (state: ReturnType<typeof store.getSnapshot>) => T) => select(useSyncExternalStore(store.subscribe, store.getSnapshot)),
    actions: store.actions, useSession: () => false, useSessions: () => undefined,
  } as ReviewFeedbackProps
  const view = render(<ReviewFeedback {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), { target: { value: 'Keep me' } })
  view.rerender(<ReviewFeedback {...props} artifact={{ ...props.artifact, callId: ToolCallId('two'), address: 'dsh-resource://plan/origin/two' } as typeof props.artifact} />)
  expect((screen.getByRole('textbox', { name: 'Review comment' }) as HTMLTextAreaElement).value).toBe('')
  view.rerender(<ReviewFeedback {...props} />)
  expect((screen.getByRole('textbox', { name: 'Review comment' }) as HTMLTextAreaElement).value).toBe('Keep me')
})

it('retries the displayed screenshot snapshot after preview bytes change', async () => {
  const store = createFeedbackStore().create()
  const original: ReviewArtifact = {
    kind: 'screenshot', sessionId: SessionId('origin'), address: 'dsh-resource://file/session/origin/shot.png',
    path: 'shot.png', mediaType: 'image/png', bytes: new Uint8Array([1, 2, 3]),
  }
  const sendFeedback = vi.fn<ReviewFeedbackProps['sendFeedback']>()
    .mockRejectedValueOnce(new Error('image capability unavailable')).mockResolvedValueOnce(undefined)
  const props = {
    artifact: original, sessionId: original.sessionId, sendFeedback, t: makeTranslate(en),
    useStore: <T,>(select: (state: ReturnType<typeof store.getSnapshot>) => T) => select(useSyncExternalStore(store.subscribe, store.getSnapshot)),
    actions: store.actions, useSession: () => false, useSessions: () => undefined,
  } as ReviewFeedbackProps
  const view = render(<ReviewFeedback {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Review comment' }), { target: { value: 'Fix original screenshot' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }))
  await screen.findByRole('alert')
  view.rerender(<ReviewFeedback {...props} artifact={{ ...original, bytes: new Uint8Array([9]) }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Retry feedback' }))
  await screen.findByText('Feedback accepted by the Session')
  expect(sendFeedback.mock.calls[1]?.[0]).toEqual(original)
  expect((screen.getByRole('textbox', { name: 'Review comment' }) as HTMLTextAreaElement).value).toBe('')
})
