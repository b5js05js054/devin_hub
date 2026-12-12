/** Runtime-owned lifetime for delegation model discovery. */

import { Context, Service } from '@deepseek-ai/cordis'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { createListSubagentModels } from './list-models.ts'
import type { ModelSelectionPolicy } from './model-selection.ts'

/**
 * Retain route discovery until this delegation consumer releases it.
 * @param ctx - consumer context whose subagent runtime owns discovery.
 * @param policy - Route policy captured for this Session.
 * @returns the consumer's effect-scoped release function.
 */
export function registerListSubagentModels(ctx: Context, policy: ModelSelectionPolicy): () => void {
  return ctx.get('subagentModelDiscovery')!.acquire(ctx, policy)
}

interface DiscoveryRegistration {
  readonly policy: ModelSelectionPolicy
  readonly unregister: () => void
  refs: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Runtime-owned shared model-discovery registrations for delegation consumers. */
    subagentModelDiscovery: SubagentModelDiscovery
  }
}

/** Shared discovery registrations keyed by ToolRuntime isolation label and exact scope. */
export class SubagentModelDiscovery extends Service {
  private readonly registrations = new Map<symbol, Map<ScopeKey | undefined, DiscoveryRegistration>>()

  constructor(private readonly owner: Context) {
    super(owner, 'subagentModelDiscovery')
  }

  /**
   * Share one discovery definition until its last delegation consumer leaves.
   * @param consumer - consumer context whose fiber owns this reference, with tools injected.
   * @param policy - immutable Session route policy; conflicting same-scope policies reject.
   * @returns the exact effect disposer that releases the consumer's reference.
   */
  acquire(consumer: Context, policy: ModelSelectionPolicy): () => void {
    const realm = consumer[Context.isolate].tools!
    const scope = scopeOf(consumer)
    const dispose = consumer.effect(() => {
      let scopes = this.registrations.get(realm)
      let entry = scopes?.get(scope)
      if (entry !== undefined) {
        if (entry.policy.routes.length !== policy.routes.length || !entry.policy.routes.every(route =>
          policy.routes.some(candidate => candidate.provider === route.provider && candidate.model === route.model))) {
          throw new Error('conflicting subagent model-selection policies in one tool scope')
        }
        entry.refs += 1
      } else {
        // Retain the caller's registry realm and exact scope, but not its fiber lifetime.
        const registration = consumer.extend({ fiber: this.owner.fiber })
        const tools = registration.get('tools')!
        let unregister: () => void
        entry = { policy, refs: 1, unregister: () => unregister() }
        if (scopes === undefined) this.registrations.set(realm, scopes = new Map())
        scopes.set(scope, entry)
        try {
          unregister = tools.register(createListSubagentModels(registration, policy), {
            available: () => policy.routes.length > 0,
          })
        } catch (error) {
          scopes.delete(scope)
          if (scopes.size === 0) this.registrations.delete(realm)
          throw error
        }
      }
      return () => {
        entry.refs -= 1
        if (entry.refs !== 0) return
        scopes!.delete(scope)
        if (scopes!.size === 0) this.registrations.delete(realm)
        entry.unregister()
      }
    }, 'subagentModelDiscovery.acquire()')
    // oxlint-disable-next-line typescript/no-misused-promises -- synchronous cleanup; retain the exact Cordis disposer.
    return dispose
  }
}
