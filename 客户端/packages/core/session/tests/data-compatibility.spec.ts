/** Session data construction keeps the released Session class and publication lifecycle. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import SessionStore, { Session, SessionId, SessionLogOffset, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

describe('data-backed Session compatibility', () => {
  it('commits through the supplied data before publishing and keeps Session identity', async () => {
    const ctx = new Context()
    const events: SessionEvent[] = []
    const header = Object.freeze({ version: SESSION_FORMAT_VERSION, id: SessionId('data-backed'), createdAt: 1, isSeeded: false })
    const view = {
      header, inheritedEventCount: SessionLogOffset(0),
      get seq() { return SessionLogOffset(events.length) },
      get isEmpty() { return events.length === 0 },
      snapshotEvents: () => Object.freeze([...events]),
      readEvents: () => Promise.resolve(Object.freeze([...events])),
    }
    const data = {
      ...view,
      append: (batch: readonly SessionEvent[]) => { events.push(...batch) },
      readonlyView: () => view,
      flush: async () => {},
      close: async () => {},
    }
    try {
      await ctx.plugin(SessionStore)
      expect(Session).toHaveProperty('fromData')
      const session = Session.fromData(data, { mode: 'create' })
      expect(session).toBeInstanceOf(Session)
      expect(session.readonlyView()).toBe(view)
      expect(ctx.sessions.get(header.id)).toBeUndefined()
      const detach = ctx.sessions.enter(session)
      ctx.sessions.announce(session)
      ctx.on('session/event', (published, event) => {
        expect(published).toBe(session)
        expect(events.at(-1)).toBe(event)
      })
      const event = session.append('turn/start', { turn: 1 })
      expect(events).toEqual([event])
      expect(await session.readEvents()).toEqual([event])
      expect(session.seq).toBe(1)
      detach()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('does not publish an event when its data refuses the commit', async () => {
    const ctx = new Context()
    const header = Object.freeze({ version: SESSION_FORMAT_VERSION, id: SessionId('data-rejects'), createdAt: 1, isSeeded: false })
    const view = { header, inheritedEventCount: SessionLogOffset(0), seq: SessionLogOffset(0), isEmpty: true,
      snapshotEvents: () => [], readEvents: async () => [],
    }
    const data = { ...view, readonlyView: () => view, append: () => { throw new Error('data closed') }, flush: async () => {}, close: async () => {} }
    try {
      await ctx.plugin(SessionStore)
      const session = Session.fromData(data, { mode: 'create' })
      const detach = ctx.sessions.enter(session)
      ctx.sessions.announce(session)
      let notifications = 0
      ctx.on('session/event', () => { notifications++ })
      expect(() => session.append('turn/start', { turn: 1 })).toThrow('data closed')
      expect(await session.readEvents()).toEqual([])
      expect(session.surface.nodes).toEqual([])
      expect(notifications).toBe(0)
      detach()
    } finally { await ctx.fiber.dispose() }
  })
})
