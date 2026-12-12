/** Host-only Agent terminal allocation and process operations. */
import type { SubprocessRuntime, SubprocessTerminalForeground, SubprocessTerminalSignal } from '@deepseek-ai/dsh-subprocess'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy, SandboxProvider } from '@deepseek-ai/dsh-sandbox'
import type { TerminalScreenPage, TerminalScreenRequest, WebTerminalInfo } from './types.ts'

/** Sandboxed Agent allocation; omitted directory uses the Session's current directory. */
export interface AgentTerminalRequest { readonly title: string; readonly cols: number; readonly rows: number; readonly cwd?: string }

/** Allocation capabilities captured together in the calling tool's execution world. */
export interface AgentTerminalExecution {
  readonly fs: FileSystem
  readonly cwd: string
  readonly policy: SandboxExecutionPolicy
  readonly terminal: Pick<SubprocessRuntime, 'terminalEnvironment' | 'resolveExecutable' | 'spawnTerminal'> & {
    readonly confine?: SandboxProvider['confine']
    readonly currentPolicy: () => SandboxExecutionPolicy
  }
}

/** Host-owned emulator position; reads never consume another observer's output. */
export interface TerminalScreenMark {
  /** @returns rendered logical lines from this position, with scrollback loss reported explicitly. */
  lines(): { readonly lines: readonly string[]; readonly truncated: boolean }
  /** Release the emulator position. */
  dispose(): void
}

/** Agent operations on one browser-visible shell; user takeover permanently revokes mutations. */
export interface AgentTerminal {
  readonly pid: number
  readonly info: WebTerminalInfo
  readonly revision: number
  /** @param revision - observed change counter. @param signal - cancellation. @returns once output or control changes. */
  changed(revision: number, signal: AbortSignal): Promise<void>
  /** @returns after already received output has reached the screen. */
  drain(): Promise<void>
  /** @param request - line window and byte limit. @returns a bounded rendered screen. */
  read(request: TerminalScreenRequest): TerminalScreenPage
  /** @returns a screen mark after prior drain; scrollback trimming reports lost output. */
  mark(): TerminalScreenMark
  /** @param data - literal input bytes. @param signal - cancellation. @returns after provider acceptance; never replays input. */
  write(data: string, signal: AbortSignal): Promise<void>
  /** @returns current foreground facts, or undefined when unavailable. */
  inspectForeground(): Promise<SubprocessTerminalForeground | undefined>
  /** @param signal - allowed foreground-group signal. @returns signalled process group. */
  signal(signal: SubprocessTerminalSignal): Promise<number>
  /** @returns after owned process cleanup; refuses after user takeover. */
  close(): Promise<void>
}
