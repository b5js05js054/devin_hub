import { describe, expect, it, vi } from 'vitest'
import { RemoteError, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionFace } from '@deepseek-ai/dsh-api-session-controller/client'
import { sendReviewFeedback, type ReviewArtifact } from '../src/client/review-feedback.ts'

const t = makeTranslate(en)
const SESSION = SessionId('origin-session')
const review = (overrides: Partial<Extract<ReviewArtifact, { kind: 'diff' }>> = {}): ReviewArtifact => ({
  kind: 'diff', sessionId: SESSION, seq: 22, turn: 4, index: 1, path: 'src/main.ts', display: 'src/main.ts', ...overrides,
})

function target(prompt: SessionFace['prompt'] = vi.fn<SessionFace['prompt']>(async () => ({ ok: true as const, value: { accepted: true as const } }))) {
  return { sessionId: SESSION, prompt }
}

describe('review feedback submission', () => {
  it('sends exact artifact identity and comment through the originating session queue', async () => {
    const prompt = vi.fn<SessionFace['prompt']>(async () => ({ ok: true as const, value: { accepted: true as const } }))
    await sendReviewFeedback(target(prompt), review(), 'Please inspect the null case.', t)
    expect(prompt).toHaveBeenCalledOnce()
    expect(prompt.mock.calls[0]?.[0]).toEqual([{ type: 'text', text: expect.stringContaining('origin-session') }])
    expect(prompt.mock.calls[0]?.[0][0]).toMatchObject({ type: 'text', text: expect.stringContaining('src/main.ts') })
    expect(prompt.mock.calls[0]?.[0][0]).toMatchObject({ type: 'text', text: expect.stringContaining('seq 22') })
    expect(prompt.mock.calls[0]?.[0][0]).toMatchObject({ type: 'text', text: expect.stringContaining('Please inspect the null case.') })
    expect(prompt.mock.calls[0]?.[1]).toBe('queue')
  })

  it('sends the exact displayed screenshot bytes as an existing image prompt part', async () => {
    const prompt = vi.fn<SessionFace['prompt']>(async () => ({ ok: true as const, value: { accepted: true as const } }))
    const bytes = new Uint8Array([0, 1, 254])
    const screenshot: ReviewArtifact = {
      kind: 'screenshot', sessionId: SESSION, address: 'dsh-resource://file/session/origin-session/image.png',
      path: 'image.png', mediaType: 'image/png', bytes,
    }
    await sendReviewFeedback(target(prompt), screenshot, 'The center label is clipped.', t)
    expect(prompt.mock.calls[0]?.[0]).toEqual([
      { type: 'image', mediaType: 'image/png', data: 'AAH+', name: 'image.png' },
      { type: 'text', text: expect.stringContaining('The center label is clipped.') },
    ])
  })

  it('does not report completion when the Host rejects prompt admission', async () => {
    const prompt = vi.fn<SessionFace['prompt']>(async () => ({ ok: false as const, error: new RemoteError('session/writer-held', 'busy', { sessionId: SESSION }) }))
    await expect(sendReviewFeedback(target(prompt), review(), 'Retry me', t)).rejects.toThrow('session/writer-held')
  })

  it('requires explicit Host acceptance before reporting success', async () => {
    const prompt = vi.fn<SessionFace['prompt']>(async () => JSON.parse('{"ok":true,"value":{"accepted":false}}'))
    await expect(sendReviewFeedback(target(prompt), review(), 'Keep this draft', t)).rejects.toThrow('not accepted')
  })

  it('refuses a different source Session before prompting', async () => {
    const prompt = vi.fn<SessionFace['prompt']>(async () => ({ ok: true as const, value: { accepted: true as const } }))
    await expect(sendReviewFeedback(target(prompt), review({ sessionId: SessionId('other-session') }), 'Wrong session', t))
      .rejects.toThrow('does not own')
    expect(prompt).not.toHaveBeenCalled()
  })

  it('keeps invalid image sources out of the prompt', async () => {
    const prompt = vi.fn<SessionFace['prompt']>(async () => ({ ok: true as const, value: { accepted: true as const } }))
    const unsupported: ReviewArtifact = {
      kind: 'screenshot', sessionId: SESSION, address: 'dsh-resource://file/session/origin-session/photo.svg',
      path: 'photo.svg', mediaType: 'image/svg+xml', bytes: new Uint8Array([1]),
    }
    await expect(sendReviewFeedback(target(prompt), unsupported, 'Review', t)).rejects.toThrow('unsupported image type')
    expect(prompt).not.toHaveBeenCalled()
  })

  it('requires a non-empty comment', async () => {
    const prompt = vi.fn<SessionFace['prompt']>(async () => ({ ok: true as const, value: { accepted: true as const } }))
    await expect(sendReviewFeedback(target(prompt), review(), '  ', t)).rejects.toThrow('comment is required')
    expect(prompt).not.toHaveBeenCalled()
  })
})
