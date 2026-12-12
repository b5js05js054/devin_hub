/** Explicit PTC entry using the existing guarded program executor. @module */
import type { Context } from '@deepseek-ai/cordis'
import { NativeToolRegistry, RUN_CODE_NAME, type ToolRegistry } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-ptc-runtime'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Cordis plugin name. */
export const name = 'ptc-tool-registry'

/** PTC presentation requires both its runtime and prompt services before activation. */
export const inject = ['tools', 'ptcRuntime', 'systemPrompt']

/**
 * Select the existing run_code transport while retaining actual nested definitions for facade readers.
 * @param ctx - Context owning the root, generated prompt sections and guarded execution.
 */
export function apply(ctx: Context): void {
  const bindings = new NativeToolRegistry('PTC root bindings')
  const root: ToolRegistry = {
    mode: 'ptc',
    register: definition => bindings.register(definition),
    include: registry => bindings.include(registry),
    get: (called, scope) => called === RUN_CODE_NAME ? ctx.tools.get(RUN_CODE_NAME, scope) : undefined,
    getAll: scope => {
      const entry = ctx.tools.get(RUN_CODE_NAME, scope)
      if (entry === undefined) throw new Error('The PTC root requires its guarded run_code transport')
      return [entry]
    },
  }
  ctx.tools.setRoot(root)
}
