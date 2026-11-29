/** Mount code navigation in shared presets when a Host provides a language service. */
import type { Context } from '@deepseek-ai/cordis'
import * as navigation from './index.ts'

/** Loader identity for the preset-local navigation plugin. */
export const name = 'tool-lsp-when-available'
/** Navigation settings passed to the tool when the service is available. */
export const Config = navigation.Config

/**
 * Register the navigation tool for the lifetime of the Host's language service.
 * @param ctx - Preset scope that owns the tool and its disposal.
 * @param config - Navigation result limits and timeout.
 */
export function apply(ctx: Context, config: navigation.Config): void {
  ctx.inject(['lsp'], (scope) => { scope.plugin(navigation, config) })
}
