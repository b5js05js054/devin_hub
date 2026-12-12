/** Package-owned Windows helper lookup; lookup never installs an SDK or starts an application. */
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { NativeError } from '@deepseek-ai/dsh-cua/native-client'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

/** Explicit package location and cancellation for native payload preparation. */
export interface NativeBuildSpec {
  packageRoot: string
  architecture: 'x64' | 'arm64'
  subprocess: Pick<SubprocessRuntime, 'spawn'>
  signal: AbortSignal
  timeoutMs: number
  graceMs: number
}

/**
 * Locate the already prepared architecture-specific payload without executing it.
 * @param spec Package location, process architecture and owning lifetime.
 * @returns Absolute helper path, after existence and cancellation checks.
 * @throws When the package has no native payload or filesystem access fails.
 */
export async function prepareNativeExecutable(spec: NativeBuildSpec): Promise<string> {
  spec.signal.throwIfAborted()
  const executable = join(spec.packageRoot, 'native', 'bin', `win-${spec.architecture}`, 'dsh-cua-windows.exe')
  try { await access(executable) } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new NativeError('NATIVE_PAYLOAD_MISSING', `Windows CUA helper is missing at ${executable}. Prepare the native payload with an already installed compatible .NET SDK, or configure an absolute helperPath. No SDK or executable was started.`, { cause: error })
    }
    throw error
  }
  spec.signal.throwIfAborted()
  return executable
}
