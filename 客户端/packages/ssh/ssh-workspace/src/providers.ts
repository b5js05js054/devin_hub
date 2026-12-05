/** Private provider tree for a single, user-authorized OpenSSH connection. */
import { Context, FiberState, type Fiber } from '@deepseek-ai/cordis'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy'
import SshConnection from '@deepseek-ai/dsh-ssh'
import SshFileSystem from '@deepseek-ai/dsh-fs-ssh'
import SshSubprocessRuntime from '@deepseek-ai/dsh-subprocess-ssh'
import Lsp from '@deepseek-ai/dsh-lsp'
import * as LspStdio from '@deepseek-ai/dsh-lsp-stdio'
import type { WorkspaceChoice, World } from './workspace.ts'

/**
 * Mount the selected SSH provider and its paired filesystem, PTY and language server.
 * @param row - the configured workspace the person selected at the prompt.
 * @param stop - cancellation of selection or profile shutdown.
 * @returns verified canonical coordinates and providers private to this generation.
 */
export async function openSshWorkspace(row: WorkspaceChoice, stop: AbortSignal): Promise<World> {
  stop.throwIfAborted()
  const ctx = new Context()
  const fibers: Fiber[] = []
  const mount = async (fiber: Fiber & PromiseLike<Fiber>) => {
    fibers.push(fiber)
    await fiber
    stop.throwIfAborted()
    if (fiber.state !== FiberState.ACTIVE) throw new Error('The SSH workspace provider could not activate.')
  }
  let closing: Promise<void> | undefined
  const close = (): Promise<void> => closing ??= (async () => {
    stop.removeEventListener('abort', cancel)
    const errors = []
    for (const fiber of [...fibers].reverse()) {
      try { await fiber.dispose() } catch (error) { errors.push(error) }
    }
    await ctx.fiber.dispose()
    if (errors.length) throw new AggregateError(errors, 'Workspace cleanup could not be confirmed.')
  })()
  const cancel = () => { void close().catch(() => {}) } // The opening caller or the active session joins close().
  stop.addEventListener('abort', cancel, { once: true })
  try {
    await mount(ctx.plugin(SshConnection, row.ssh))
    const ssh = ctx.ssh
    const { workspace: root } = await ssh.ready
    stop.throwIfAborted()
    await mount(ctx.plugin(SessionProjectionRegistry))
    await mount(ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: root }))
    await mount(ctx.plugin(SshFileSystem))
    await mount(ctx.plugin(SshSubprocessRuntime))
    await mount(ctx.plugin(Lsp))
    await mount(ctx.plugin(LspStdio, row.language))
    ssh.disconnected.throwIfAborted()
    return { root, signal: ssh.disconnected, fs: ctx.fs, subprocess: ctx.subprocess, lsp: ctx.lsp, close }
  } catch (error) { await close(); throw error }
}
