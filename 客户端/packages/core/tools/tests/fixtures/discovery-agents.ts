/** Production Agents for registration and model-presentation tests. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'

/**
 * @param ctx - test owner for the services and live Agents.
 * @param discovery - initial visibility of deferred tools.
 * @returns a factory for independent Agents sharing the mounted registry.
 */
export async function mountDiscoveryAgents(ctx: Context, discovery: boolean): Promise<(id: string) => Promise<Agent>> {
  await mountAgentLoopTestDependencies(ctx, { tools: { discovery } })
  const loop = await mountAgentLoopTestHarness(ctx)
  return id => loop.create(SessionId(id), { provider: 'fixture', model: 'label-reader' })
}
