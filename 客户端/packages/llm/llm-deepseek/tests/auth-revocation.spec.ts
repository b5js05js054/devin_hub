/** Captured account revocation stops transport without becoming caller cancellation or fallback. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adapter, chunks, options, sse, textEvents } from './helpers.ts'

afterEach(() => { vi.unstubAllGlobals() })

function signedOut() {
  const revoked = new AbortController()
  const reason = Object.assign(new Error('The DeepSeek account signed out during the request'), { code: 'ACCOUNT_REVOKED' })
  const provider = adapter({}, { resolveAuth: async () => ({ headers: { 'x-dsh-auth-token': 'captured-token' }, revoked: revoked.signal }) })
  return { provider, revoked, reason }
}

describe('captured DeepSeek authentication revocation', () => {
  it('refuses a captured grant revoked before dispatch without sending a request', async () => {
    const { provider, revoked, reason } = signedOut()
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(sse(textEvents)))
    vi.stubGlobal('fetch', fetchImpl)
    revoked.abort(reason)
    await expect(chunks(provider.stream(options()))).rejects.toMatchObject({ code: 'AUTH', cause: reason })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('withdraws the in-flight request signal and reports authentication instead of caller cancellation', async () => {
    const { provider, revoked, reason } = signedOut()
    let aborted = false
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      revoked.abort(reason)
      aborted = init?.signal?.aborted === true
      if (aborted) throw init?.signal?.reason
      return new Response(sse(textEvents))
    })
    vi.stubGlobal('fetch', fetchImpl)
    await expect(chunks(provider.stream(options()))).rejects.toMatchObject({ code: 'AUTH', cause: reason })
    expect(aborted).toBe(true)
    expect(fetchImpl).toHaveBeenCalledOnce()
  })
})
