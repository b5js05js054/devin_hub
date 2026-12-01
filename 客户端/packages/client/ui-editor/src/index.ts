/** Read-only IDE Host assembly. Browser rendering remains in the separate client entry. */
import type { Context } from '@deepseek-ai/cordis'
import { HostConfig } from './host/config.ts'
import { IdeGit } from './host/git.ts'
import { IdeLanguage } from './host/language.ts'

export type { IdeGit, IdeLanguage }

declare module '@deepseek-ai/cordis' {
  interface Context {
    ideGit: IdeGit
    ideLanguage: IdeLanguage
  }
}

/** Loader-visible plugin name. */
export const name = 'ui-editor'
/** Required Host capabilities; LSP and confined-mode sandbox remain optional at runtime. */
export const inject = ['fs', 'subprocess', 'sandboxPolicy', 'sessions']
/** Validated resource bounds shared by the two independent Remote services. */
export const Config = HostConfig
/** IDE Host configuration accepted by the Loader. */
export type Config = HostConfig

/** Register independent Git and language services under this plugin's disposable scope.
 * @param ctx - Host plugin context.
 * @param config - Loader-validated executable and resource bounds.
 * @returns once the owned services have registered.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  await ctx.plugin(IdeGit, config)
  await ctx.plugin(IdeLanguage, config)
}
