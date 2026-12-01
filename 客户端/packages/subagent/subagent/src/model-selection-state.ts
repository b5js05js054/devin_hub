/** Durable per-session authority shared by delegation consumers. */

import type { Context } from '@deepseek-ai/cordis'
import { z as zod } from 'zod'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { assertAllowedModelRoutes, type AllowedModelRoute, type ModelSelectionPolicy } from './model-selection.ts'

/** Stored preference supplied by the Host settings owner. */
export interface SubagentModelSelectionSettings {
  /** Whether newly composed top-level Sessions receive model selection. */
  enabled: boolean
  /** Exact child LLM routes offered to newly composed top-level Sessions. */
  allowedModels: AllowedModelRoute[]
}

/** Read-only Host preference consumed only while composing delegation definitions. */
export interface SubagentModelSelectionPreference {
  /**
   * Read the Host preference for the next eligible Session composition.
   * @returns a detached snapshot of the enabled state and exact allowed routes.
   */
  current(): SubagentModelSelectionSettings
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
    }
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Exact routes authorized for child LLM selection, or null when disabled. */
    subagentModelSelectionPolicy: AllowedModelRoute[] | null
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
 */
export function recordSubagentModelSelection(
  projections: Pick<SessionProjectionRegistry, 'stateOf'>,
  session: Session,
  allowedModels: readonly AllowedModelRoute[],
): void {
  if (subagentModelSelectionPolicy(projections, session) !== undefined) return
  session.append('subagent/model-selection-policy', {
    allowedModels: allowedModels.map(route => ({ ...route })),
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
  if (allowedModels === undefined) {
    const parentId = target.header.origin === 'subagent' ? target.header.parentSession : undefined
    if (parentId !== undefined) {
      const sessions = ctx.get('sessions')
      if (sessions === undefined) throw new Error('tool-subagent: child model-selection inheritance requires the Session registry')
      const parent = sessions.get(parentId)
      allowedModels = parent === undefined ? undefined : subagentModelSelectionPolicy(ctx.sessionProjections, parent)
    } else if (freshSession) {
      const current = settings.current()
      allowedModels = current.enabled ? current.allowedModels : undefined
    }
  }
  if (allowedModels !== undefined) recordSubagentModelSelection(ctx.sessionProjections, target, allowedModels)
  return allowedModels === undefined ? undefined : { routes: allowedModels }
}
