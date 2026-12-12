/** Paired operation capabilities captured for one tool execution tree. */
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy, SandboxProvider } from '@deepseek-ai/dsh-sandbox'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { ShellExecutor } from '@deepseek-ai/dsh-shell'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

/** PTY methods bound to the captured providers; unavailable provider lifetimes reject instead of using replacements. */
export interface ExecutionWorldTerminal {
  readonly terminalEnvironment: SubprocessRuntime['terminalEnvironment']
  readonly resolveExecutable: SubprocessRuntime['resolveExecutable']
  readonly spawnTerminal: SubprocessRuntime['spawnTerminal']
  /** Absent when confined terminal allocation is unavailable; full-access allocation needs none. */
  readonly confine?: SandboxProvider['confine']
  /** Recheck authority through the captured policy provider without selecting another execution world. */
  readonly currentPolicy: () => SandboxExecutionPolicy
}

/** Files and optional commands in one path namespace; missing capabilities never fall back to the host. */
export interface ExecutionWorld {
  readonly fs: FileSystem
  /** Absent only for an agentless default call, which retains provider directory defaults. */
  readonly cwd?: string
  /** Absent when the selected world has no command executor. */
  readonly shell?: ShellExecutor
  /** Absent when this captured world has no explicitly paired PTY capability. */
  readonly terminal?: ExecutionWorldTerminal
  /** Standing policy with a workspace root in this world's path namespace, when confinement is available. */
  readonly sandboxPolicy?: SandboxExecutionPolicy
}

/**
 * Synchronously capture selection and authority without I/O. Undefined selects the default world;
 * a returned resolver opens only the captured selection and rejects rather than falling back.
 * @param exec - root execution whose token owns the captured selection.
 * @returns a lazy resolver, or undefined when no selection applies.
 */
export type ExecutionWorldCapture = (exec: ToolExecution) => (() => Promise<ExecutionWorld>) | undefined
