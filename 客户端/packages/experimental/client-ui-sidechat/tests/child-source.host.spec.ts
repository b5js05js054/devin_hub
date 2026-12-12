/** A runtime-owned child must not bypass source restrictions by omitting origin metadata. */
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import { composition } from './composition.ts'

it('refuses an Agent-owned child even if its header has no subagent origin', async () => {
  const { ctx, root } = await composition()
  const parent = await ctx.agentLoop.create(SessionId('parent'), {}, { cwd: root })
  const handle = await ctx.agents.create({ sessionId: SessionId('legacy-child'), parentAgent: parent, meta: { cwd: root, parentSession: parent.id } })
  handle.agent.session.append('turn/start', { turn: 1 })
  await expect(ctx.sidechat.fork({ sessionId: handle.agent.id })).rejects.toMatchObject({ code: 'gateway/bad-request' })
  expect(ctx.sessions.list()).toHaveLength(2)
})
