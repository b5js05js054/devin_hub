// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentBrowserOutcome } from '@deepseek-ai/dsh-browser-use'
import { afterEach, expect, it, vi } from 'vitest'
import { mountAgentBrowser } from '../src/client/electron/agent-request.ts'
import type { DesktopBrowserBridge } from '../src/types.ts'

const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

function fixture() {
  const ctx = new Context(); contexts.push(ctx)
  const owner = ctx.extend({}); const other = ctx.extend({})
  const sessionId = 'session-a' as SessionId
  const scopeOf = (target: Context) => target === owner ? sessionId : target === other ? 'session-b' as SessionId : undefined
  let listener: ((this: Context, request: { sessionId: SessionId; commands: readonly (readonly string[])[]; agent: Context; signal: AbortSignal }, next: () => Promise<AgentBrowserOutcome>) => Promise<AgentBrowserOutcome>) | undefined
  const remove = vi.fn(() => { listener = undefined })
  ctx.provide('sessions', { scopeOf, sessionOf: (target: Context) => scopeOf(target) === undefined ? undefined : { id: scopeOf(target) } } as never)
  ctx.provide('remote', { $on: (_event: string, value: typeof listener) => { listener = value; return remove } } as never)
  const runAgent = vi.fn<NonNullable<DesktopBrowserBridge['runAgent']>>(async () => ({ kind: 'unbound' }))
  const cancelAgent = vi.fn<NonNullable<DesktopBrowserBridge['cancelAgent']>>(async () => {})
  const bridge = { acquire: vi.fn(), release: vi.fn(), onOpenRequested: vi.fn(), runAgent, cancelAgent } satisfies DesktopBrowserBridge
  mountAgentBrowser(ctx, bridge)
  const next = vi.fn(async (): Promise<AgentBrowserOutcome> => ({ kind: 'unbound' }))
  const dispatch = (signal = new AbortController().signal, target = owner, claimed = sessionId) => {
    if (listener === undefined) throw new Error('browser request listener missing')
    return listener.call(target, { sessionId: claimed, commands: [['get', 'title']], agent: target, signal }, next)
  }
  return { ctx, owner, other, sessionId, runAgent, cancelAgent, dispatch, next, remove, listener: () => listener }
}

it('delegates only never-authorized outcomes and keeps stopped failures handled', async () => {
  const h = fixture()
  expect(await h.dispatch()).toEqual({ kind: 'unbound' }); expect(h.next).toHaveBeenCalledOnce()
  h.next.mockClear()
  h.runAgent.mockResolvedValueOnce({ kind: 'handled', output: { results: [{ command: ['get', 'title'], success: false, error: 'Stopped; Allow again.' }], skipped: 0, files: [] } })
  expect(await h.dispatch()).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  expect(h.next).not.toHaveBeenCalled()
})

it('rejects a mismatched dispatch Session without executing or falling back', async () => {
  const h = fixture()
  expect(await h.dispatch(undefined, h.other)).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  expect(h.runAgent).not.toHaveBeenCalled(); expect(h.next).not.toHaveBeenCalled()
})

it('translates local cancellation to a request id and waits for both acknowledgements at unload', async () => {
  const h = fixture(); const host = new AbortController(); const pending = Promise.withResolvers<AgentBrowserOutcome>()
  const cancellation = Promise.withResolvers<void>()
  h.runAgent.mockReturnValueOnce(pending.promise)
  h.cancelAgent.mockReturnValueOnce(cancellation.promise)
  const run = h.dispatch(host.signal)
  expect(h.runAgent).toHaveBeenCalledWith(h.sessionId, expect.stringMatching(/^[0-9a-f-]{36}$/iu), [['get', 'title']])
  const requestId = h.runAgent.mock.calls[0]![1]
  host.abort()
  expect(h.cancelAgent).toHaveBeenCalledExactlyOnceWith(requestId)
  let disposed = false; const closing = h.ctx.fiber.dispose().then(() => { disposed = true })
  pending.resolve({ kind: 'unbound' })
  await Promise.resolve(); await Promise.resolve(); expect(disposed).toBe(false)
  cancellation.resolve()
  await expect(run).resolves.toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  await closing
  expect(h.listener()).toBeUndefined(); expect(h.next).not.toHaveBeenCalled()
})

it('does not start a pre-cancelled request or fall back after cancellation', async () => {
  const h = fixture(); const host = new AbortController(); host.abort()
  expect(await h.dispatch(host.signal)).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  expect(h.runAgent).not.toHaveBeenCalled(); expect(h.next).not.toHaveBeenCalled()
})
