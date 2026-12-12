/** One independent provider route layered beside the adapter's providers dictionary. */
import type { Context, Fiber } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-settings'
import { ProviderConfig, resolveProfiles, rowProfile } from './config.ts'
import type { ProviderRowConfig } from './config.ts'
import type {} from './registry.ts'

export const name = 'llm-pi-ai-provider'
export const inject = ['piAiProviders']
export const Config = ProviderConfig

/** Register this row and update its profile without changing its composition position. */
export function apply(ctx: Context, config: ProviderRowConfig): void {
  ctx.on('internal/config', function (this: Fiber, _raw, next) {
    const candidate = next() as ProviderRowConfig
    if (this === ctx.fiber) resolveProfiles({ [candidate.provider]: structuredClone(rowProfile(candidate)) })
    return candidate
  }, { prepend: true })
  const registration = ctx.piAiProviders.register(config.provider, rowProfile(config))
  ctx.on('loader/volatile-update', () => { registration.replace(rowProfile(config)) })
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
