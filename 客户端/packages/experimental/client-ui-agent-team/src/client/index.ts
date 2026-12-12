/** Browser entry registering the Agent Teams conversation-header action. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import agentTeamRemote from '@deepseek-ai/dsh-agent-team/remote'
import { mountAgentTeamUi } from './mount.ts'

export { inject } from './mount.ts'
export type { TeamActionInjected, TeamActionProps, TeamSubagentMode } from './TeamAction.tsx'
export type { TeamKey } from './locales.ts'

/**
 * Register the Team locale dictionaries and header action on the Client Context.
 * @param ctx - Client Context with the declared `inject` services available.
 * @returns the complete UI and generated Remote disposer.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  return await mountAgentTeamUi(ctx, agentTeamRemote)
}
