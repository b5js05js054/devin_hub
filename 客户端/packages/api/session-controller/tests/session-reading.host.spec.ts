/** Host reading records observed through Session Control and the Remote executor. */
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import TypertGatewayService from '@deepseek-ai/dsh-api-gateway'
import { SESSION_FORMAT_VERSION, SessionId, type Session } from '@deepseek-ai/dsh-session'
import { SessionPersistenceRevision, type SessionPersistenceSnapshot } from '@deepseek-ai/dsh-session-persistence'
import type { PeerId, PeerScope, Principal } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { SessionControlFrame, SessionReadingRequest } from '../src/types.ts'
import { createSessionTestController } from './test-remote.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    'reading-guest': { readonly kind: 'reading-guest' }
  }
}

const ID = SessionId('reading-session')
const COLD = SessionId('cold-reading-session')
const OWNER: Principal = { kind: 'owner' }
const GUEST: Principal = { kind: 'reading-guest' }

type ProjectionFrame = Extract<SessionControlFrame, { type: 'projection' }>

async function host() {
  const ctx = new Context()
  const controllerLifetime = new AbortController()
  onTestFinished(async () => {
    controllerLifetime.abort()
    await ctx.fiber.dispose()
  })
  await ctx.plugin(TypertRegistry)
  await mountAgentLoopTestDependencies(ctx)
  const loop = await mountAgentLoopTestHarness(ctx)
  const stored: SessionPersistenceSnapshot = {
    header: { id: COLD, version: SESSION_FORMAT_VERSION, createdAt: 1, isSeeded: false, cwd: '/work' },
    revision: SessionPersistenceRevision('cold-row'),
  }
  const stat = vi.fn(async (id: SessionId, _options?: { signal?: AbortSignal }) => id === COLD ? stored : undefined)
  const agent = await loop.create(ID)
  ctx.provide('sessionPersistence', { stat } as never)
  createSessionTestController(ctx, { defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: '/work' })
  await ctx.plugin(TypertGatewayService)
  const peer = (principal: Principal, id: string): PeerScope => ({
    id: id as PeerId, ctx, principal, interactions: 'answer', signal: controllerLifetime.signal,
    dispose: async () => {},
  })
  const follow = async (id: string, principal = OWNER) => {
    const source = await ctx.typertGateway.stream({ peer: peer(principal, id), namespace: 'session', method: 'control', args: {} })
    const iterator = source[Symbol.asyncIterator]() as AsyncIterator<SessionControlFrame>
    const next = await iterator.next()
    if (next.done === true || next.value.type !== 'baseline') throw new Error('Missing control baseline')
    return { baseline: next.value.value, iterator }
  }
  const mark = (request: SessionReadingRequest, principal = OWNER) => ctx.typertGateway.invoke({
    peer: peer(principal, 'reading-writer'), namespace: 'session', method: 'markReading', args: { request },
  })
  return { ctx, session: agent.session, controllerLifetime, follow, mark, stat }
}

function finishTurn(session: Session, turn: number) {
  session.append('turn/start', { turn })
  return session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

async function nextReading(iterator: AsyncIterator<SessionControlFrame>): Promise<ProjectionFrame> {
  for (;;) {
    const frame = await iterator.next()
    if (frame.done === true) throw new Error('Control closed before the reading update')
    if (frame.value.type === 'projection' && frame.value.key === 'session-controller/reading') return frame.value
    if (frame.value.type !== 'projection') throw new Error('Control update cannot be consumed by an existing Client')
  }
}

it('shares a live completion and an explicit read across streams and reconnects', async () => {
  const h = await host()
  const a = await h.follow('owner-a')
  const b = await h.follow('owner-b')
  expect(a.baseline.reading).toEqual([])
  const completed = finishTurn(h.session, 1)
  const left = await nextReading(a.iterator)
  const right = await nextReading(b.iterator)
  expect(left).toEqual(right)
  expect(left.reading!).toMatchObject({ sessionId: ID, completedSeq: completed.seq, readSeq: null, manualUnread: false })

  await h.mark({ sessionId: ID, action: { kind: 'mark', unread: false, revision: left.reading!.revision } })
  const read = await nextReading(b.iterator)
  expect(read).toEqual(await nextReading(a.iterator))
  expect(read.reading!).toMatchObject({ completedSeq: completed.seq, readSeq: completed.seq, manualUnread: false })
  await a.iterator.return?.()
  expect((await h.follow('owner-a-reconnected')).baseline.reading).toEqual([read.reading!])
  expect(h.session.snapshotEvents().filter(event => event.type === 'turn/end')).toEqual([completed])
})

it('leaves a newer turn and a newer manual unread in place when an older read arrives', async () => {
  const h = await host()
  expect((await h.follow('initial')).baseline.reading).toEqual([])
  const first = finishTurn(h.session, 1)
  const initial = (await h.follow('before-second')).baseline.reading![0]!
  const second = finishTurn(h.session, 2)
  await h.mark({ sessionId: ID, action: { kind: 'acknowledge', completedSeq: first.seq } })
  const latest = (await h.follow('after-stale-confirm')).baseline.reading![0]!
  expect(latest).toMatchObject({ completedSeq: second.seq, readSeq: null })
  await h.mark({ sessionId: ID, action: { kind: 'mark', unread: true, revision: latest.revision } })
  await expect(h.mark({ sessionId: ID, action: { kind: 'mark', unread: false, revision: initial.revision } }))
    .rejects.toMatchObject({ code: 'session/reading-changed' })
  await h.mark({ sessionId: ID, action: { kind: 'acknowledge', completedSeq: second.seq } })
  expect((await h.follow('after-confirm')).baseline.reading).toEqual([
    expect.objectContaining({ completedSeq: second.seq, readSeq: second.seq, manualUnread: true }),
  ])
})

it('withholds sharing from a non-owner even with a new action granted on the Session', async () => {
  const h = await host()
  h.ctx.remoteAccess.registerPolicy('reading-guest', { bindings: () => [
    { role: { name: 'test-control', resource: 'global', actions: ['session/control'] }, resource: { kind: 'global' } },
    {
      role: { name: 'test-session', resource: 'session', actions: ['session/control', 'session/markReading'] },
      resource: { kind: 'session', id: ID },
    },
  ] })
  expect((await h.follow('owner')).baseline.reading).toEqual([])
  finishTurn(h.session, 1)
  const guest = await h.follow('guest', GUEST)
  expect(guest.baseline.projections).toHaveProperty(ID)
  expect(guest.baseline).not.toHaveProperty('reading')
  await expect(h.mark({ sessionId: ID, action: { kind: 'mark', unread: true, revision: null } }, GUEST))
    .rejects.toMatchObject({ code: 'remote-access/denied', details: { reason: 'owner-required' } })
  const pending = guest.iterator.next()
  finishTurn(h.session, 2)
  // A later allowed projection must arrive without a reading frame ahead of it.
  h.session.append('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [] })
  await expect(pending).resolves.toMatchObject({ value: { type: 'projection', sessionId: ID } })
})

it('marks a cold ordinary Session without opening it and clears records at Host restart', async () => {
  const h = await host()
  expect((await h.follow('owner')).baseline.reading).toEqual([])
  await h.mark({ sessionId: COLD, action: { kind: 'mark', unread: true, revision: null } })
  expect(h.stat.mock.calls.map(([sessionId]) => sessionId)).toEqual([COLD])
  expect(h.stat.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  expect(h.ctx.sessions.get(COLD)).toBeUndefined()
  const closing = await h.follow('closing')
  expect(closing.baseline.reading).toEqual([expect.objectContaining({ sessionId: COLD, manualUnread: true })])
  h.controllerLifetime.abort()
  await expect(closing.iterator.next()).rejects.toMatchObject({ code: 'gateway/cancelled' })
  await h.ctx.fiber.dispose()

  const restarted = await host()
  expect((await restarted.follow('restarted')).baseline.reading).toEqual([])
})

it('rejects an invalid completion position through the Remote executor', async () => {
  const h = await host()
  await expect(h.mark({ sessionId: ID, action: { kind: 'acknowledge', completedSeq: -1 as never } }))
    .rejects.toMatchObject({ code: 'gateway/bad-request' })
  expect((await h.follow('unchanged')).baseline.reading).toEqual([])
})

it('leaves the previous reading state alone when a cold metadata lookup fails', async () => {
  const h = await host()
  await h.mark({ sessionId: COLD, action: { kind: 'mark', unread: true, revision: null } })
  const previous = (await h.follow('before-failure')).baseline.reading![0]!
  h.stat.mockRejectedValueOnce(new Error('unreadable metadata'))
  await expect(h.mark({ sessionId: COLD, action: { kind: 'mark', unread: false, revision: previous.revision } }))
    .rejects.toMatchObject({ code: 'session/reading-unavailable' })
  expect((await h.follow('after-failure')).baseline.reading).toEqual([previous])
})

it('does not create reading records for subagents or nonexistent Sessions', async () => {
  const h = await host()
  expect((await h.follow('owner')).baseline.reading).toEqual([])
  const child = h.ctx.sessions.create(SessionId('reading-child'), { meta: { origin: 'subagent', parentSession: ID } })
  finishTurn(child, 1)
  for (const id of [child.id, SessionId('absent-reading-session')]) {
    await expect(h.mark({ sessionId: id, action: { kind: 'mark', unread: true, revision: null } }))
      .rejects.toMatchObject({ code: 'session/not-found' })
  }
  expect((await h.follow('unchanged')).baseline.reading).toEqual([])
})
