/** Exact live tree ownership shared by collaboration and budget accounting. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { SubagentError } from './error.ts'

/**
 * Follow subagent-owned live parent edges, never ordinary fork metadata.
 * @param ctx - context carrying exact Agent ownership and Session projections.
 * @param agent - exact live member whose root is required.
 * @returns the same live root used for shared budget accounting.
 * @throws SHARED_BUDGET_ROOT when a delegated member has no verified live parent chain.
 */
export function verifiedTreeRoot(ctx: Context, agent: Agent): Agent {
  const seen = new Set<SessionId>()
  let member = agent
  while (true) {
    if (ctx.agents.get(member.id) !== member || seen.has(member.id)) {
      throw new SubagentError('Tree access requires the exact live root and parent chain. Reopen the root session.', 'SHARED_BUDGET_ROOT')
    }
    seen.add(member.id)
    const identity = ctx.get('sessionProjections')?.snapshot(member.session, ['subagent']).values.subagent
    const delegated = member.session.header.origin === 'subagent'
      || identity != null && member.session.isOwnSeq(identity.seq)
    if (!delegated) return member
    const parentId = member.session.header.parentSession
    const parent = parentId === undefined ? undefined : ctx.agents.get(parentId)
    if (parent === undefined || !ctx.agents.isOwnedBy(member.id, parent)) {
      throw new SubagentError('Tree access requires the exact live root and parent chain. Reopen the root session.', 'SHARED_BUDGET_ROOT')
    }
    member = parent
  }
}
