/** Host smart-routing policy for independently composed local children. */
import type { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent, type AgentOptions } from '@deepseek-ai/dsh-agent'
import { parentAgentOptionsForDelegation } from '@deepseek-ai/dsh-subagent'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { SubagentTask } from '@deepseek-ai/dsh-subagent'
import type { AllowedModelRoute, SmartSubagentRoutingPolicy } from '@deepseek-ai/dsh-subagent/internal'

/**
 * Capture one task's route before delegation awaits; dynamic primary routes require a live owned user-root chain.
 * @param ctx - Runtime registry used to verify every parent relationship.
 * @param parent - Exact delegating Agent.
 * @param policy - Session-captured dynamic or historical static policy.
 * @param task - Optional classification; omitted metadata uses the primary model.
 * @returns Detached route from the authorized role or trusted root's current selection.
 */
export function captureSmartSubagentRoute(
  ctx: Context, parent: Agent, policy: SmartSubagentRoutingPolicy, task: SubagentTask | undefined,
): AllowedModelRoute {
  const lightweight = task !== undefined && task.complexity !== 'complex'
    && (task.kind === 'judgment' || task.kind === 'selection' || task.kind === 'extraction')
  const route = lightweight ? policy.lightweightModel : policy.primaryModel
  if (route !== 'session') return { ...route }

  const agents = ctx.get('agents')
  if (agents === undefined) throw new Error('smart subagent routing requires a live root and parent chain')
  let root = parent
  const seen = new Set<Agent>()
  for (;;) {
    if (seen.has(root) || agents.get(root.id) !== root) break
    seen.add(root)
    if (root.session.header.origin !== 'subagent') {
      const selected = agentEvents(ctx, root).waterfall('agent/current-model', {}, () => undefined)
        ?? parentAgentOptionsForDelegation(root)
      if (selected.provider === undefined || selected.model === undefined) {
        throw new Error('smart subagent routing requires a provider and model on the trusted root Session')
      }
      return { provider: selected.provider, model: selected.model }
    }
    const parentId = root.session.header.parentSession
    if (parentId === undefined) break
    const owner = agents.get(parentId)
    if (owner === undefined || !agents.isOwnedBy(root.id, owner)) break
    root = owner
  }
  throw new Error('smart subagent routing requires a live root and parent chain')
}

/**
 * Validate the captured route and select one exact model-owned effort before startup.
 * @param llm - Host runtime owning the model directory and request validation.
 * @param route - Detached route sampled before any delegation await.
 * @param task - Planner classification; omission conservatively selects complex primary work.
 * @param requested - Existing options whose route-owned fields are replaced.
 * @param signal - Cancellation before any child is created.
 * @returns Effective provider/model/effort with non-route options preserved.
 */
export async function resolveSmartSubagentOptions(
  llm: LlmRuntime,
  route: AllowedModelRoute,
  task: SubagentTask | undefined,
  requested: AgentOptions | undefined,
  signal: AbortSignal,
): Promise<AgentOptions> {
  const complexity = task?.complexity ?? 'complex'
  const info = await llm.resolveModelInfo(route.provider, route.model, signal)
  const efforts = info.reasoning?.efforts ?? []
  const index = complexity === 'simple' ? 0
    : complexity === 'standard' ? Math.floor((efforts.length - 1) / 2) : efforts.length - 1
  const effort = efforts[index]?.id
  const { provider: _provider, model: _model, reasoningEffort: _effort, ...remaining } = requested ?? {}
  const options = { ...remaining, ...route, ...effort === undefined ? {} : { reasoningEffort: effort } }
  await llm.resolveCallConfig(options, signal)
  return options
}
