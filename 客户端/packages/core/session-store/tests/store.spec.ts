/** The new store entry keeps the existing nominal service and its publication transaction. */
import { Context } from '@deepseek-ai/cordis'
import LegacyStore, { Session, SessionId, SessionLogOffset, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'

it('prepares supplied data without store publication through the same store class', async () => {
  const entry = await import('../src/index.ts')
  expect(entry).toHaveProperty('default')
  if (!('default' in entry)) throw new Error('SessionStore is unavailable')
  expect(entry.default).toBe(LegacyStore)
  const ctx = new Context()
  try {
    await ctx.plugin(entry.default)
    const header: SessionHeader = { version: SESSION_FORMAT_VERSION, id: SessionId('store-data'), createdAt: 1, isSeeded: false }
    const data = { header, inheritedEventCount: SessionLogOffset(0), seq: SessionLogOffset(0), isEmpty: true,
      snapshotEvents: () => [], readEvents: async () => [], append: () => {},
      readonlyView() { return this }, flush: async () => {}, close: async () => {},
    }
    const session = ctx.sessions.prepare(data, { mode: 'create' })
    expect(session).toBeInstanceOf(Session)
    expect(session.id).toBe(header.id)
    expect(ctx.sessions.list()).toEqual([])
    const detach = ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    expect(ctx.sessions.get(header.id)).toBe(session)
    detach()
    expect(ctx.sessions.list()).toEqual([])
  } finally { await ctx.fiber.dispose() }
})
