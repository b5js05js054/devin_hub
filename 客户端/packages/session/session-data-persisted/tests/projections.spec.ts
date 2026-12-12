/** Provider data preserves plugin-owned message interpretation accepted during validation. */
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { Session, SessionId, SessionLogOffset, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { imageOffloadProjection } from '@deepseek-ai/dsh-compaction-image-offload/projection'
import PersistedData from '../src/index.ts'
import { expect, it } from 'vitest'

it('creates data containing a required image projection without losing its supplied interpreter', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    ctx.sessions.registerMessageProjection(imageOffloadProjection)
    await ctx.plugin(PersistedData)
    const id = SessionId('projected-data')
    const header: SessionHeader = { version: SESSION_FORMAT_VERSION, id, createdAt: 1, isSeeded: false }
    const user = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment: { attachmentId: `sha256:${'a'.repeat(64)}` as never, mediaType: 'image/png', bytes: 1, width: 1, height: 1 } }] })
    const data = await ctx.sessionData.create(header, { inheritedEventCount: SessionLogOffset(0), seed: [
      { type: 'user/message', seq: SessionSeq(0), time: 1, data: user, surfaceOp: 'append' },
      { type: 'image/offload', seq: SessionSeq(1), time: 2, data: { targets: [{ seq: SessionSeq(0), imageIndexes: [0] }] } },
    ] })
    try {
      const session = Session.fromData(data, { mode: 'restore' }, ctx.sessions.messageProjections)
      expect(session.deriveMessages()[0]?.content[0]).toMatchObject({ type: 'image', offloaded: true })
    } finally { await data.close() }
  } finally { await ctx.fiber.dispose() }
})
