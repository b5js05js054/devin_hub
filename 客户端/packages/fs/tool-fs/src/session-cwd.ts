/**
 * Explicit filesystem and directory resolution for one captured execution world.
 * Agentless default calls retain the filesystem provider's directory defaults.
 * @module @deepseek-ai/dsh-tool-fs/session-cwd
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { ExecutionWorld } from '@deepseek-ai/dsh-execution-world'

/**
 * Pair path resolution options with the filesystem captured for this execution.
 * @param ctx - context containing the injected execution-world service.
 * @param exec - tool execution supplying the agent and cancellation.
 * @returns the captured world and its filesystem resolution options.
 */
export async function sessionFiles(
  ctx: Context,
  exec: ToolExecution,
): Promise<ExecutionWorld & { resolveOptions: { cwd?: string; signal: AbortSignal } }> {
  const world = await ctx.executionWorlds.resolve(exec)
  return { ...world, resolveOptions: { ...world.cwd === undefined ? {} : { cwd: world.cwd }, signal: exec.signal } }
}
