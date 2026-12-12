/** Durable per-session authority shared by delegation consumers. */

import type { Context } from '@deepseek-ai/cordis'
import { z as zod } from 'zod'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { assertAllowedModelRoutes, type AllowedModelRoute, type ModelSelectionPolicy } from './model-selection.ts'
import { assertSmartSubagentRouting, type SmartSubagentRoutingPolicy, type SmartSubagentRoutingSettings } from './smart-routing.ts'

/** Stored preference supplied by the Host settings owner. */
export interface SubagentModelSelectionSettings {
  /** Whether newly composed top-level Sessions receive model selection. */
  enabled: boolean
  /** Exact child LLM routes offered to newly composed top-level Sessions. */
  allowedModels: AllowedModelRoute[]
  /** Optional default-off automatic role selection for new Sessions. */
  smartRouting?: SmartSubagentRoutingSettings
}

/** Read-only Host preference consumed only while composing delegation definitions. */
export interface SubagentModelSelectionPreference {
  /**
   * Read the Host preference for the next eligible Session composition.
   * @returns a detached snapshot of the enabled state and exact allowed routes.
   */
  current(): SubagentModelSelectionSettings
  /**
   * Read routes allowed for the next delegation; omitted implementations use their stored preference.
   * @returns current allowed routes, or undefined while live selection is disabled.
   */
  allowedRoutes?(): AllowedModelRoute[] | undefined
  /**
   * Read the default route for the next delegation.
   * @returns the current default, or undefined to inherit the compatible parent route.
   */
  defaultRoute?(): AllowedModelRoute | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** User preference sampled when a new Session receives delegation tools. */
    subagentModelSelection: SubagentModelSelectionPreference
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Records that this session's delegation tool exposes child provider,
     * model, and reasoning-effort selection. Appended before the first model
     * request; absence means the fixed-route definition. Log-only: it carries
     * no `surfaceOp` and never enters model history.
     */
    'subagent/model-selection-policy': {
      /** Exact routes this Session may select explicitly for a child. */
      allowedModels: AllowedModelRoute[]
      /** Optional enabled role mapping; absence preserves manual selection. */
      smartRouting?: SmartSubagentRoutingPolicy
    }
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Exact routes authorized for child LLM selection, or null when disabled. */
    subagentModelSelectionPolicy: AllowedModelRoute[] | null
    /** Automatic model roles captured with the Session's authorization policy. */
    subagentSmartRoutingPolicy: SmartSubagentRoutingPolicy | null
  }
}

const modelSelectionPolicySchema: zod.ZodType<AllowedModelRoute[] | null> = zod.array(zod.object({
  provider: zod.string().min(1),
  model: zod.string().min(1),
}).strict()).min(1).nullable()

/** Host-only projection of the durable model-selection policy. */
export const subagentModelSelectionProjectionDefinition = {
  key: 'subagentModelSelectionPolicy',
  stateVersion: 1,
  stateSchema: modelSelectionPolicySchema,
  init: () => null,
  apply: (policy, event) => {
    if (policy !== null || event.type !== 'subagent/model-selection-policy') return policy
    const { allowedModels } = event.data
    assertAllowedModelRoutes(allowedModels)
    if (allowedModels.length === 0) {
      throw new Error('subagent/model-selection-policy requires at least one route')
    }
    return allowedModels
  },
} satisfies ProjectionDefinition<'subagentModelSelectionPolicy', AllowedModelRoute[] | null>

const smartRoutingPolicySchema = zod.object({
  primaryModel: zod.union([zod.literal('session'), zod.object({ provider: zod.string().min(1), model: zod.string().min(1) }).strict()]),
  lightweightModel: zod.object({ provider: zod.string().min(1), model: zod.string().min(1) }).strict(),
}).strict().nullable()

/** Host-only projection of the automatic role mapping in a captured Session policy. */
export const subagentSmartRoutingProjectionDefinition = {
  key: 'subagentSmartRoutingPolicy',
  stateVersion: 2,
  stateSchema: smartRoutingPolicySchema,
  init: () => null,
  apply: (policy, event) => {
    if (policy !== null || event.type !== 'subagent/model-selection-policy') return policy
    if (event.data.smartRouting === undefined) return null
    assertSmartSubagentRouting({ enabled: true, ...event.data.smartRouting }, event.data.allowedModels)
    return event.data.smartRouting
  },
} satisfies ProjectionDefinition<'subagentSmartRoutingPolicy', SmartSubagentRoutingPolicy | null>

/**
 * Read the automatic model roles captured for one Session.
 * @param projections - Registry that owns the policy projection.
 * @param session - Session whose durable policy is read.
 * @returns A detached role mapping, or undefined when smart routing was disabled.
 */
export function subagentSmartRoutingPolicy(
  projections: Pick<SessionProjectionRegistry, 'stateOf'>,
  session: Session,
): SmartSubagentRoutingPolicy | undefined {
  const policy = projections.stateOf(session, 'subagentSmartRoutingPolicy')
  return policy == null ? undefined : {
    primaryModel: policy.primaryModel === 'session' ? 'session' : { ...policy.primaryModel },
    lightweightModel: { ...policy.lightweightModel },
  }
}

/**
 * Read the exact route list captured for a model-selectable definition.
 * @param projections - registry that owns the policy projection.
 * @param session - session whose durable decision is read.
 * @returns a detached route list, or undefined for the fixed-route definition.
 */
export function subagentModelSelectionPolicy(
  projections: Pick<SessionProjectionRegistry, 'stateOf'>,
  session: Session,
): AllowedModelRoute[] | undefined {
  return projections.stateOf(session, 'subagentModelSelectionPolicy')?.map(route => ({ ...route }))
}

/**
 * Append the route policy once, before its definition can reach a model request.
 * @param projections - registry that owns the policy projection.
 * @param session - session receiving the model-selectable definition.
 * @param allowedModels - exact routes the definition may select explicitly.
 * @param smartRouting - Optional enabled model roles recorded with that authorization.
 */
export function recordSubagentModelSelection(
  projections: Pick<SessionProjectionRegistry, 'stateOf'>,
  session: Session,
  allowedModels: readonly AllowedModelRoute[],
  smartRouting?: SmartSubagentRoutingPolicy,
): void {
  if (subagentModelSelectionPolicy(projections, session) !== undefined) return
  session.append('subagent/model-selection-policy', {
    allowedModels: allowedModels.map(route => ({ ...route })),
    ...smartRouting === undefined ? {} : { smartRouting },
  })
}

/**
 * Capture a Session's existing or inherited policy, sampling Host preferences only for a fresh root.
 * Disabled and historical Sessions stay fixed-route unless they already carry an enabled policy.
 * @param ctx - delegation composition with Session projections and optional Session registry.
 * @param target - Session receiving its delegation definitions.
 * @param settings - Host preference; omission disables model-facing selection for this consumer.
 * @returns captured exact routes, or undefined when selection is disabled.
 */
export function captureSubagentModelSelection(
  ctx: Context,
  target: Session,
  settings: SubagentModelSelectionPreference | undefined,
): ModelSelectionPolicy | undefined {
  if (settings === undefined) return undefined
  const freshSession = target.firstLiveSeq === 0
    // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
    && target.eventAt(SessionSeq(0))?.type !== 'session/end-seed'
  let allowedModels = subagentModelSelectionPolicy(ctx.sessionProjections, target)
  let smartRouting = subagentSmartRoutingPolicy(ctx.sessionProjections, target)
  if (allowedModels === undefined) {
    const parentId = target.header.origin === 'subagent' ? target.header.parentSession : undefined
    if (parentId !== undefined) {
      const sessions = ctx.get('sessions')
      if (sessions === undefined) throw new Error('tool-subagent: child model-selection inheritance requires the Session registry')
      const parent = sessions.get(parentId)
      allowedModels = parent === undefined ? undefined : subagentModelSelectionPolicy(ctx.sessionProjections, parent)
      smartRouting = parent === undefined ? undefined : subagentSmartRoutingPolicy(ctx.sessionProjections, parent)
    } else if (freshSession) {
      const current = settings.current()
      allowedModels = current.enabled ? current.allowedModels : undefined
      if (current.enabled && current.smartRouting?.enabled === true) {
        smartRouting = assertSmartSubagentRouting({ ...current.smartRouting, primaryModel: 'session' }, current.allowedModels)
      }
    }
  }
  if (allowedModels !== undefined) recordSubagentModelSelection(ctx.sessionProjections, target, allowedModels, smartRouting)
  return allowedModels === undefined ? undefined : {
    routes: allowedModels,
    ...smartRouting === undefined ? {} : { smartRouting },
  }
}
