/** Host-owned opt-in setting for model-selectable subagent delegation. */
import type { Volatile } from '@deepseek-ai/cordis'

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { captureSmartSubagentRoute, resolveSmartSubagentOptions } from './smart-routing.ts'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import {
  AllowedModelRouteSchema,
  assertAllowedModelRoutes,
  type AllowedModelRoute,
  type SubagentModelSelectionSettings,
  type SmartSubagentRoutingSettings,
  SmartSubagentRoutingSettingsSchema,
  assertSmartSubagentRouting,
  captureSubagentModelSelection,
  subagentModelSelectionProjectionDefinition, subagentSmartRoutingProjectionDefinition,
  subagentSmartRoutingPolicy,
} from '@deepseek-ai/dsh-subagent/internal'

export type { SubagentModelSelectionSettings } from '@deepseek-ai/dsh-subagent/internal'

/** Optional deployment base for the preference. */
export interface Config {
  /** Initial enabled state inherited when the user document does not override it. */
  enabled: Volatile<boolean>
  /** Initial route list inherited when the user document does not override it. */
  allowedModels: Volatile<AllowedModelRoute[]>
  /** Optional automatic role selection, sampled only for new Sessions. */
  smartRouting?: Volatile<SmartSubagentRoutingSettings | undefined>
}

/** Singleton settings owner read when delegation tools are composed for a Session. */
export class SubagentModelSelectionConfig extends Service {
  static Config = z.object({
    enabled: z.boolean().default(false).volatile(),
    allowedModels: z.array(AllowedModelRouteSchema).default([]).volatile(),
    smartRouting: SmartSubagentRoutingSettingsSchema.volatile(),
  })

  constructor(ctx: Context, private config: Config) {
    super(ctx, 'subagentModelSelection')
    ctx.inject(['sessionProjections', 'subagents'], (binding) => {
      binding.sessionProjections.register(subagentModelSelectionProjectionDefinition)
      binding.sessionProjections.register(subagentSmartRoutingProjectionDefinition)
      binding.on('agent/created', ({ agent }) => {
        const parentId = agent.session.header.origin === 'subagent' ? agent.session.header.parentSession : undefined
        const parent = parentId === undefined ? undefined : binding.get('sessions')?.get(parentId)
        if (parent !== undefined && subagentSmartRoutingPolicy(binding.sessionProjections, parent) !== undefined) {
          captureSubagentModelSelection(binding, agent.session, this)
        } else if (parentId === undefined && agent.session.firstLiveSeq === 0
          // oxlint-disable-next-line typescript/no-deprecated -- Detect the existing durable seed marker.
          && agent.session.eventAt(SessionSeq(0))?.type !== 'session/end-seed') {
          const current = this.current()
          if (current.enabled && current.smartRouting?.enabled === true) {
            captureSubagentModelSelection(binding, agent.session, this)
          }
        }
      })
      binding.on('subagent/resolve-options', async (spec, provider, next) => {
        // Fork prefixes and external runtimes retain their independently owned model configuration.
        const policy = provider.inheritsParentContext || provider.prepareContinuable === undefined
          || !provider.capabilities.agentOptions ? undefined
          : subagentSmartRoutingPolicy(binding.sessionProjections, spec.request.parent.session)
        spec.signal.throwIfAborted()
        const route = policy === undefined ? undefined
          : captureSmartSubagentRoute(binding, spec.request.parent, policy, spec.request.task)
        const requested = await next()
        if (route === undefined) return requested
        const llm = binding.get('llm')
        if (llm === undefined) throw new Error('smart subagent routing requires the llm service')
        return resolveSmartSubagentOptions(llm, route, spec.request.task, requested, spec.signal)
      })
    })
  }

  /**
   * Read a detached selection preference for the next eligible Session composition.
   * @returns the enabled state and exact allowed routes.
   */
  current(): SubagentModelSelectionSettings {
    const enabled = this.config.enabled.get()
    const allowedModels = this.config.allowedModels.get()
    assertAllowedModelRoutes(allowedModels)
    if (enabled && allowedModels.length === 0) {
      throw new Error('enabled subagent model selection requires at least one allowed model')
    }
    const configured = this.config.smartRouting?.get()
    const smartRouting = configured === undefined ? undefined : { ...configured, primaryModel: 'session' as const }
    if (enabled) assertSmartSubagentRouting(smartRouting, allowedModels)
    return {
      enabled, allowedModels: allowedModels.map(route => ({ ...route })),
      ...smartRouting === undefined ? {} : {
        smartRouting: {
          enabled: smartRouting.enabled,
          primaryModel: 'session',
          ...smartRouting.lightweightModel === undefined ? {} : { lightweightModel: { ...smartRouting.lightweightModel } },
        },
      },
    }
  }

}

export const name = 'subagent-model-selection-settings'
export default SubagentModelSelectionConfig
