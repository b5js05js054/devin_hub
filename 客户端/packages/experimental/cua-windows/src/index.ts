/** Optional Windows CUA provider, adapted to the current application object API. */
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { CuaConfig, installCua } from '@deepseek-ai/dsh-cua'
import { prepareNativeExecutable } from './native-build.ts'
import { createNativeChannel } from './native-channel.ts'

/** Loader plugin identity. */
export const name = 'experimental-cua-windows'
/** Services shared by native execution and application authorization. */
export const inject = ['computerUse', 'tools', 'systemPrompt', 'subprocess', 'agents']
/** Per-Agent helper limits and live application grants. */
export interface Config extends CuaConfig {
  /** Windows application and capture readiness polling interval, in milliseconds. */
  pollIntervalMs: number
}
/** Validate provider configuration before preparing native execution. */
export const Config = Schema.object({
  ...CuaConfig.dict,
  pollIntervalMs: Schema.number().step(1).min(1).max(2 ** 31 - 1).default(25),
}) as Schema<Record<string, unknown>, Config>

const guidance = `Computer Use on Windows:
Select an application by its exact PID, executable path or unambiguous name, then obtain application consent. Read fresh accessibility state and use its current element indices; select a window explicitly when several windows exist. Use screenshots before absolute coordinates. Prefer accessibility actions. Windows privilege denial, read-only controls, cancellation and uncertain outcomes are final for that operation: do not retry through a different input route. Actions report dispatch, not success; read fresh state to verify effects. Keyboard text and clipboard paste may require the authorized window to be foreground; they do not activate it implicitly. Hover can move the system pointer. Do not operate an unrelated application or bypass a refusal.`

/**
 * Mount the opt-in provider without touching an application during setup.
 * @param ctx Owning Host services.
 * @param config Validated native limits and grants.
 * @returns Completion after payload lookup and reversible tool registration.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  let helperPath = config.helperPath
  if (helperPath !== undefined) {
    if (!isAbsolute(helperPath)) throw new Error('Windows CUA helperPath must be absolute')
  } else {
    if (process.platform !== 'win32' || (process.arch !== 'x64' && process.arch !== 'arm64')) {
      throw new Error('Windows CUA requires Windows x64 or arm64; other hosts need an explicit helperPath')
    }
    helperPath = await prepareNativeExecutable({
      packageRoot: resolve(fileURLToPath(new URL('..', import.meta.url))), architecture: process.arch,
      subprocess: ctx.subprocess, signal: new AbortController().signal, timeoutMs: config.buildTimeoutMs, graceMs: config.graceMs,
    })
  }
  installCua(ctx, config, { helperPath, createChannel: (owner, native) => createNativeChannel(owner, native, config.pollIntervalMs),
    guidance, description: 'Discover Windows applications, inspect permissions, select an authorized application and window, read UI Automation state, capture screenshots or dispatch input. Use appHandle from getApp and observe fresh state to verify effects.',
  })
}
