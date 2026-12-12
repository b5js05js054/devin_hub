/** Shared discovery registration with operation-time Host route authorization. */
import type { Context } from '@deepseek-ai/cordis'
import { registerListSubagentModels as acquireDiscovery } from '@deepseek-ai/dsh-subagent/internal'
import type { ModelSelectionPolicy } from './model-selection.ts'

/**
 * Retain shared discovery while resolving its allowed routes at every read.
 * @param ctx - Consumer scope carrying tools and the shared discovery owner.
 * @param policy - Captured policy for legacy consumers; omitted when selection starts disabled.
 * @param readPolicy - Live authorization reader; omission preserves the captured policy.
 * @returns Effect-scoped release function for this consumer.
 */
export function registerListSubagentModels(
  ctx: Context,
  policy?: ModelSelectionPolicy,
  readPolicy?: () => ModelSelectionPolicy | undefined,
): () => void {
  return acquireDiscovery(ctx, readPolicy === undefined ? policy ?? { routes: [] } : {
    get routes() { return readPolicy()?.routes ?? [] },
  })
}
