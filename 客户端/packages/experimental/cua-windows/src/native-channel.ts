/** Managed Windows helper transport, retaining one process per Agent. */
import { NativeError, type NativeChannel, type NativeClientConfig } from '@deepseek-ai/dsh-cua/native-client'

import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

/**
 * Open a per-Agent helper without reconnecting or replaying failed input.
 * @param owner Managed subprocess service that owns the helper range.
 * @param config Explicit resource limits and native executable.
 * @param pollIntervalMs Windows application and capture readiness polling interval.
 * @returns Ordered streams and their joined cleanup acknowledgement.
 */
export function createNativeChannel(owner: { subprocess: Pick<SubprocessRuntime, 'spawn'> }, config: NativeClientConfig, pollIntervalMs: number): NativeChannel {
  const handle = owner.subprocess.spawn({
    argv: [config.helperPath, '--legacy-stdio', '--config', JSON.stringify({
      maxRequestBytes: config.maxRequestBytes, maxResponseBytes: config.maxResponseBytes,
      timeoutMs: config.timeoutMs, screenshotTimeoutMs: config.screenshotTimeoutMs,
      axTimeoutMs: config.axTimeoutMs, graceMs: config.graceMs, textEventIntervalMs: config.textEventIntervalMs, pollIntervalMs,
    })],
    cwd: config.cwd, graceMs: config.graceMs,
    stdio: { stdin: 'pipe', stdout: 'pipe', stderr: { maxBytes: 65_536 } },
  })
  const { stdin, stdout } = handle
  if (stdin === undefined || stdout === undefined) {
    handle.terminate()
    throw new NativeError('NATIVE_IO', 'Windows helper requires piped standard input and output')
  }
  let closing: Promise<void> | undefined
  const close = (): void => {
    closing ??= (async () => {
      stdin.end()
      const timer = setTimeout(() => { handle.terminate() }, config.graceMs)
      try {
        await handle.done
        if (!await handle.waitForExit()) throw new NativeError('NATIVE_CLEANUP', 'Windows helper process range did not exit')
      } finally { clearTimeout(timer) }
    })()
    // NativeClient joins this same cleanup promise before settling a transport failure.
    void closing.catch((error: unknown) => { stdout.destroy(error instanceof Error ? error : new Error(String(error))) })
  }
  const done = handle.done.then((outcome) => {
    if (outcome.exitCode !== 0 || outcome.signal !== null) {
      throw new NativeError('NATIVE_EXITED', `Windows helper exited (${String(outcome.exitCode)}, ${String(outcome.signal)}): ${handle.collected.stderr?.readFrom(0).text ?? 'no diagnostics'}. Input outcome may be unknown; observe before further input.`)
    }
  })
  return { stdin, stdout, done, close, waitForClose() { close(); return closing! } }
}
