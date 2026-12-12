/** Side-chat lineage is not subagent delegation and retains its own header discriminator. */
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { checkSessionLog, SessionId, SessionLogOffset, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'

it('preserves side origin in detached data and old store creation without adding delegation', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    const header: SessionHeader = {
      version: SESSION_FORMAT_VERSION, id: SessionId('side-data'), createdAt: 1, isSeeded: false, origin: 'side' as const,
    }
    expect(checkSessionLog(header.id, header, [], SessionLogOffset(0)).header).toEqual(header)
    const session = ctx.sessions.create(SessionId('side-session'), { meta: { origin: 'side' } })
    expect(session.header.origin).toBe('side')
    expect(session.header.delegationDepth).toBeUndefined()
    expect(ctx.sessions.create(SessionId('subagent-stays'), { meta: { origin: 'subagent', delegationDepth: 1 } }).header)
      .toMatchObject({ origin: 'subagent', delegationDepth: 1 })
  } finally { await ctx.fiber.dispose() }
})
