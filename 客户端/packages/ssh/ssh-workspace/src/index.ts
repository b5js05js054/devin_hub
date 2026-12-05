/** Standalone human-operated dsh profile. A configured workspace is opened only after selection. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-cmdline'
import schema from '@deepseek-ai/schemastery'
import SshConnection from '@deepseek-ai/dsh-ssh'
import * as LspStdio from '@deepseek-ai/dsh-lsp-stdio'
import { WorkspaceDesk, type WorkspaceChoice, type Limits } from './workspace.ts'
import { openSshWorkspace } from './providers.ts'
import { runWorkspaceConsole } from './console.ts'
import { processConsole } from './tty.ts'

/** Loader identifier for the local human console. */
export const name = 'ssh-workspace'
/** Profile launcher services used for arguments and ordered startup/exit. */
export const inject = ['cmdlineArgs', 'appReady', 'appExit']

/** User-maintained list of authorized development workspaces and interactive limits. */
export interface Config extends Limits {
  /** Authorized workspace choices displayed in the local operator console. */
  workspaces: WorkspaceChoice[]
}
export const Config: schema<Config> = schema.object({
  workspaces: schema.array(schema.object({
    id: schema.string().required(), label: schema.string().required(), ssh: SshConnection.Config.required(), language: LspStdio.Config.required(),
    preview: schema.union([schema.object({
      port: schema.number().min(1).max(65535).required(),
      timeoutMs: schema.number().min(1).max(2_147_483_647).default(5000),
    })]),
  })).required(),
  maxFileBytes: schema.number().min(1).max(8 * 1024 * 1024).default(1024 * 1024),
  terminalGraceMs: schema.number().min(1).max(2_147_483_647).default(2000),
})

/**
 * Start the operator console after the dedicated profile becomes ready.
 * @param ctx - profile launcher.
 * @param config - authorized workspace list and limits for this process.
 */
export function apply(ctx: Context, config: Config): void {
  const ready = ctx.get('appReady')!, exit = ctx.get('appExit')!, args = ctx.get('cmdlineArgs')!.get()
  const desk = new WorkspaceDesk(config.workspaces, openSshWorkspace, config)
  ctx.effect(() => {
    const stop = new AbortController()
    let runner: Promise<void> | undefined
    const cancel = ready.onReady(() => {
      runner = runWorkspaceConsole(desk, args, processConsole(), stop.signal).then(code => {
        if (!stop.signal.aborted) exit(code)
      }).catch(() => {
        process.stderr.write('SSH workspace stopped. Remote cleanup could not be confirmed.\n')
        if (!stop.signal.aborted) exit(1)
      })
    })
    return async () => { cancel(); stop.abort(); await desk.disconnect(); await runner }
  }, 'ssh-workspace.console')
}
