/** Explicit native entry points over the existing scoped tool facade. @module */
import type { Context } from '@deepseek-ai/cordis'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'native-tool-registry'

/** Required scoped tool registration and execution service. */
export const inject = ['tools']

/**
 * Select native entry points for the mounting scope without replacing tool ownership or policy.
 * @param ctx - Context owning the root selection and its disposer.
 */
export function apply(ctx: Context): void {
  ctx.tools.setRoot(new NativeToolRegistry())
}
