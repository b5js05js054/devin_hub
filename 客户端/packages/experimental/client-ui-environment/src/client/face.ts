/** Client callback types derive from this package's generated Remote namespace. */
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-experimental-client-ui-environment/remote'

/** The generated namespace is the single source for callable argument and result types. */
type EnvironmentRemote = TypertClientRemote['environmentOption']

/** Independent reads started together only when a user opens or reloads the selector. */
export interface EnvironmentRead {
  readonly hosts: Awaited<ReturnType<EnvironmentRemote['list']>>
  readonly current: Awaited<ReturnType<EnvironmentRemote['current']>>
}

/** Narrow callbacks for one exact Session; no service object or Context enters a component. */
export interface EnvironmentInjected {
  readonly load: (signal: AbortSignal) => Promise<EnvironmentRead>
  readonly select: (
    selection: Parameters<EnvironmentRemote['setSelection']>[1],
    signal: AbortSignal,
  ) => ReturnType<EnvironmentRemote['setSelection']>
}
