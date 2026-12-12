/** Model close and owner teardown have different authority after human takeover. */
import { Context } from '@deepseek-ai/cordis'
import Agents, { type Agent } from '@deepseek-ai/dsh-agent'
import { unsupportedInbox } from '@deepseek-ai/dsh-agent-loop-testkit'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished } from 'vitest'
import Terminals from '../src/index.ts'
import type { TerminalBackendSession, TerminalSendRequest, TerminalSessionStatus } from '../src/types.ts'

class TransferredSession implements TerminalBackendSession {
  readonly motd = 'ready'
  takenOver = true
  released = false
  closeReasons: string[] = []
  disposeReasons: string[] = []

  startSend(_request: TerminalSendRequest): never { throw new Error('No send in lifecycle tests') }
  read() { return { text: 'user process stays alive', totalLines: 1, lineBegin: 0, lineEnd: 1, truncated: false } }
  async signal(): Promise<never> { throw Object.assign(new Error('The user owns input'), { code: 'TERMINAL_USER_CONTROL' }) }
  status(): TerminalSessionStatus { return { kind: 'running' } }
  async close(reason: string): Promise<void> {
    this.closeReasons.push(reason)
    if (this.takenOver) throw Object.assign(new Error('The user owns input'), { code: 'TERMINAL_USER_CONTROL' })
    this.released = true
  }
  async dispose(reason: string): Promise<void> { this.disposeReasons.push(reason); this.released = true }
}

async function fixture() {
  const ctx = new Context()
  const session = new TransferredSession()
  onTestFinished(async () => { session.takenOver = false; await ctx.fiber.dispose() })
  await ctx.plugin(Agents)
  const registry = await ctx.plugin(Terminals)
  const scope = await ctx.plugin(() => {})
  const id = SessionId('lifecycle-owner')
  const owner: Agent = {
    id, ctx: scope.ctx, session: Session.create(id), options: {}, status: 'idle', inbox: unsupportedInbox(),
    send: () => {}, followup: () => {}, inject: () => {}, cancel: () => {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    runMaintenance: task => task(new AbortController().signal), whenIdle: () => Promise.resolve(),
  }
  await ctx.agents.register(owner)
  ctx.terminals.registerBackend({ type: 'transferred', spawn: async () => session })
  return { ctx, owner, scope, registry, session }
}

it('keeps model close refused and the live registry record readable after takeover', async () => {
  const { ctx, owner, session } = await fixture()
  const opened = await ctx.terminals.spawn(owner, { type: 'transferred' })
  await expect(ctx.terminals.kill(owner, opened.sessionId)).rejects.toMatchObject({ code: 'TERMINAL_USER_CONTROL' })
  expect(ctx.terminals.list(owner)).toMatchObject([{ sessionId: opened.sessionId, status: { kind: 'running' } }])
  expect(ctx.terminals.read(owner, opened.sessionId).text).toBe('user process stays alive')
  expect(session.released).toBe(false)
  expect(session.disposeReasons).toEqual([])
})

it.each(['owner', 'registry'] as const)('releases transferred backend state through dispose during %s teardown', async (kind) => {
  const { ctx, owner, scope, registry, session } = await fixture()
  await ctx.terminals.spawn(owner, { type: 'transferred' })
  await expect(kind === 'owner' ? scope.dispose() : registry.dispose()).resolves.toBeUndefined()
  expect(session.released).toBe(true)
  expect(session.closeReasons).toEqual([])
  expect(session.disposeReasons).toHaveLength(1)
})

it('uses lifecycle disposal for unpublished cancellation without reporting a model close', async () => {
  const { ctx, owner, session } = await fixture()
  const ready = Promise.withResolvers<TerminalBackendSession>()
  ctx.terminals.registerBackend({ type: 'pending-transfer', spawn: () => ready.promise })
  const stop = new AbortController()
  const reason = new Error('Caller cancelled setup')
  const opened = ctx.terminals.spawn(owner, { type: 'pending-transfer' }, stop.signal)
  stop.abort(reason)
  ready.resolve(session)
  await expect(opened).rejects.toBe(reason)
  expect(session.released).toBe(true)
  expect(session.closeReasons).toEqual([])
  expect(session.disposeReasons).toEqual(['PTY spawn rolled back'])
  expect(ctx.terminals.hasOwnerActivity(owner)).toBe(false)
})

it('retains close as the lifecycle default for existing backends without dispose', async () => {
  const { ctx, owner, scope } = await fixture()
  let closed = false
  const legacy: TerminalBackendSession = {
    motd: 'legacy', startSend: () => { throw new Error('Unused') },
    read: () => ({ text: '', totalLines: 0, lineBegin: 0, lineEnd: 0, truncated: false }),
    signal: async () => ({ delivered: true, targetPgid: 1 }), status: () => ({ kind: 'running' }),
    close: async () => { closed = true },
  }
  ctx.terminals.registerBackend({ type: 'legacy', spawn: async () => legacy })
  await ctx.terminals.spawn(owner, { type: 'legacy' })
  await scope.dispose()
  expect(closed).toBe(true)
})
