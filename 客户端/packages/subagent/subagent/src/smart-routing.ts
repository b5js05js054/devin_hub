/** Task metadata and settings shared by smart delegation consumers. */
import z from '@deepseek-ai/schemastery'
import type { SubagentTask, SubagentTaskKind, SubagentTaskComplexity } from './control-types.ts'
import type { AllowedModelRoute } from './model-selection.ts'
import { assertAllowedModelRoutes, modelRouteKey } from './model-selection.ts'

/** Lightweight preference with legacy primary routes accepted for configuration upgrades. */
export interface SmartSubagentRoutingSettings {
  readonly enabled: boolean
  /** New Sessions inherit their root model; legacy configured routes are ignored. */
  readonly primaryModel?: 'session' | AllowedModelRoute
  readonly lightweightModel?: AllowedModelRoute
}

/** Captured routing: new Sessions inherit the root model; historical route objects stay static. */
export interface SmartSubagentRoutingPolicy {
  /** Inherit the trusted live root selection, or retain an older exact route. */
  readonly primaryModel: 'session' | AllowedModelRoute
  readonly lightweightModel: AllowedModelRoute
}

const taskKinds = ['implementation', 'execution', 'planning', 'judgment', 'selection', 'extraction'] as const
const complexities = ['simple', 'standard', 'complex'] as const

/** Shared optional tool parameters; a supplied classification requires both fields. */
export const SUBAGENT_TASK_PARAMETERS = {
  task_kind: {
    type: 'string' as const, enum: [...taskKinds],
    description: 'Delegated work category. Supply together with task_complexity. Code changes, core execution, and planning use the primary model; simple judgment, selection, and extraction can use the lightweight model.',
  },
  task_complexity: {
    type: 'string' as const, enum: [...complexities],
    description: 'Task difficulty: simple, standard, or complex. Supply together with task_kind. Complex tasks use the primary model; difficulty also selects a supported reasoning effort.',
  },
}

/** Planner guidance shared by delegation tools while smart routing is enabled. */
export const SMART_SUBAGENT_ROUTING_GUIDANCE = 'Smart subagent model routing is enabled. Decompose independent work before delegation and classify each task by kind and complexity. Keep code changes, refactoring, core execution, complex planning, and mixed or uncertain work on the primary model. Use lightweight tasks for simple judgment, selection, or extraction. Classify the actual work and difficulty rather than keywords; do not start a separate classification model call. The host selects the authorized model and its supported reasoning effort for fresh local children; forked and external children retain their configured model. Do not override provider, model, or reasoning effort. Missing task metadata conservatively uses the primary model.'

/**
 * Parse optional task fields at a model or worker JSON input.
 * @param request - Task fields supplied together, or both omitted.
 * @returns The validated task, or undefined for an unclassified call.
 */
export function subagentTaskFromRequest(request: { task_kind?: string; task_complexity?: string }): SubagentTask | undefined {
  const { task_kind: kind, task_complexity: complexity } = request
  if (kind === undefined && complexity === undefined) return undefined
  if (kind === undefined || complexity === undefined) {
    throw new Error('task_kind and task_complexity must be supplied together')
  }
  if (!taskKinds.some(candidate => candidate === kind) || !complexities.some(candidate => candidate === complexity)) {
    throw new Error('unsupported subagent task kind or complexity')
  }
  return { kind: kind as SubagentTaskKind, complexity: complexity as SubagentTaskComplexity }
}

/**
 * Validate captured roles, requiring explicit authorization for lightweight and historical static primary routes.
 * @param settings - Optional smart-routing settings.
 * @param routes - Exact routes the user has authorized for delegation.
 * @returns Detached authorized roles, or undefined when disabled.
 */
export function assertSmartSubagentRouting(
  settings: SmartSubagentRoutingSettings | undefined, routes: readonly AllowedModelRoute[],
): SmartSubagentRoutingPolicy | undefined {
  if (settings?.enabled !== true) return
  const { primaryModel, lightweightModel } = settings
  if (primaryModel === undefined) throw new Error('smart subagent routing requires primaryModel')
  if (lightweightModel === undefined) throw new Error('smart subagent routing requires lightweightModel')
  for (const [role, route] of [['primaryModel', primaryModel], ['lightweightModel', lightweightModel]] as const) {
    if (route === 'session') {
      if (role !== 'primaryModel') throw new Error('lightweightModel must be an allowed model route')
      continue
    }
    assertAllowedModelRoutes([route])
    if (!routes.some(candidate => modelRouteKey(candidate) === modelRouteKey(route))) {
      throw new Error(`${role} must be an allowed model route`)
    }
  }
  return { primaryModel: primaryModel === 'session' ? 'session' : { ...primaryModel }, lightweightModel: { ...lightweightModel } }
}

/** Deployment schema for optional, default-off smart routing preferences. */
export const SmartSubagentRoutingSettingsSchema: z<SmartSubagentRoutingSettings> = z.union([z.object({
  enabled: z.boolean().default(false),
  primaryModel: z.union([z.const('session'), z.object({ provider: z.string().min(1).required(), model: z.string().min(1).required() })]),
  lightweightModel: z.union([z.object({ provider: z.string().min(1).required(), model: z.string().min(1).required() })]),
})])
