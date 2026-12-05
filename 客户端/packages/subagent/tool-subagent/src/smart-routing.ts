/** Host smart-routing policy for independently composed local children. */
import type { AgentOptions } from '@deepseek-ai/dsh-agent'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { SubagentTask } from '@deepseek-ai/dsh-subagent'
import type { SmartSubagentRoutingPolicy } from '@deepseek-ai/dsh-subagent/internal'

/**
 * Select an authorized role and one exact model-owned effort before startup.
 * @param llm - Host runtime owning the model directory and request validation.
 * @param policy - Both roles captured in the parent Session's authorization.
 * @param task - Planner classification; omission conservatively selects complex primary work.
 * @param requested - Existing options whose route-owned fields are replaced.
 * @param signal - Cancellation before any child is created.
 * @returns Effective provider/model/effort with non-route options preserved.
 */
export async function resolveSmartSubagentOptions(
  llm: LlmRuntime,
  policy: SmartSubagentRoutingPolicy,
  task: SubagentTask | undefined,
  requested: AgentOptions | undefined,
  signal: AbortSignal,
): Promise<AgentOptions> {
  const complexity = task?.complexity ?? 'complex'
  const lightweight = task !== undefined && complexity !== 'complex'
    && (task.kind === 'judgment' || task.kind === 'selection' || task.kind === 'extraction')
  const route = lightweight ? policy.lightweightModel : policy.primaryModel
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
