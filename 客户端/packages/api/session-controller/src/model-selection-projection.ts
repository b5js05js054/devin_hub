/** Core-owned durable model-selection projection mounted for API-only compositions. */
import type { Context } from '@deepseek-ai/cordis'
import { modelSelectionProjectionDefinition } from '@deepseek-ai/dsh-agent'

/**
 * Retain the same projection registered by the production Agent driver.
 * @param ctx - Session Controller context carrying the projection registry.
 */
export function installModelSelectionProjection(ctx: Context): void {
  ctx.sessionProjections.register(modelSelectionProjectionDefinition)
}
