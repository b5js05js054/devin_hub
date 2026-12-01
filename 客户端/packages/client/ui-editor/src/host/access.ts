/** Canonical workspace access and typed failure translation shared by the IDE Host services. */
import { posix, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'
import type {} from './types.ts'

/** One canonical workspace in the mounted filesystem's execution world. */
export interface WorkspaceRoot {
  readonly target: FsTarget
  readonly path: string
}

/** Read an error's machine code without depending on cross-package class identity.
 * @param error - caught provider failure.
 * @returns its stable code, or its Error name when no code exists.
 */
export function sourceCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') return error.code
  return error instanceof Error ? error.name : 'UNKNOWN'
}

/** Translate filesystem and access failures without returning provider paths or stderr.
 * @param error - failure at an IDE Host operation.
 * @returns the typed Remote failure to propagate.
 */
export function hostError(error: unknown): Error {
  if (remoteErrorOf(error) !== undefined) return error as Error
  const code = sourceCode(error)
  if (['FS_PERMISSION_DENIED', 'FS_SANDBOX_DENIED', 'EACCES', 'EPERM', 'SANDBOX_UNAVAILABLE'].includes(code)) {
    return new RemoteError('ide-host/denied', 'Workspace access was refused; check the current Session policy.', { sourceCode: code }, { cause: error })
  }
  return new RemoteError('ide-host/io', 'Workspace access failed.', { sourceCode: code }, { cause: error })
}

/** Operation owner: disposal cancels and joins every pending call before releasing services. */
export class HostOperations {
  private readonly lifetime = new AbortController()
  private readonly pending = new Set<Promise<unknown>>()

  constructor(ctx: Context) {
    ctx.effect(() => async () => {
      this.lifetime.abort(new Error('IDE Host disposed'))
      await Promise.allSettled([...this.pending])
    }, 'IDE Host pending operations')
  }

  /** Run one bounded operation under caller and plugin cancellation.
   * @param signal - caller cancellation.
   * @param timeoutMs - complete call deadline.
   * @param action - operation that honors the fused signal and joins owned work.
   * @returns the complete result, or a typed cancellation, timeout or provider failure.
   */
  run<T>(signal: AbortSignal, timeoutMs: number, action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const operation = (async () => {
      using timer = deadline(AbortSignal.any([signal, this.lifetime.signal]), timeoutMs, 'IDE_HOST_TIMEOUT')
      try {
        timer.signal.throwIfAborted()
        const result = await action(timer.signal)
        timer.signal.throwIfAborted()
        return result
      } catch (error: unknown) {
        if (timeoutOf(timer.signal, 'IDE_HOST_TIMEOUT') !== undefined) {
          throw new RemoteError('ide-host/timeout', 'IDE query timed out; narrow the request or retry.', { timeoutMs }, { cause: error })
        }
        if (timer.signal.aborted) throw new RemoteError('gateway/cancelled', 'IDE query cancelled.', {}, { cause: error })
        throw hostError(error)
      }
    })()
    this.pending.add(operation)
    void operation.then(() => { this.pending.delete(operation) }, () => { this.pending.delete(operation) })
    return operation
  }
}

/** Resolve the header-derived root without accepting any caller-supplied root override.
 * @param ctx - mounted filesystem.
 * @param scope - trusted workspace lookup result.
 * @param signal - call cancellation.
 * @returns the canonical existing workspace directory.
 */
export async function workspaceRoot(ctx: Context, scope: WorkspaceFileScope, signal: AbortSignal): Promise<WorkspaceRoot> {
  signal.throwIfAborted()
  const target = await ctx.fs.resolve(scope.workspaceRoot, { signal })
  const info = await ctx.fs.stat(target, signal)
  if (info?.type !== 'directory') throw new RemoteError('ide-host/not-found', 'Session workspace directory is unavailable.', { path: '.' })
  return { target, path: ctx.fs.processPath(target) }
}

/** Resolve one workspace path and verify filesystem authority before another capability uses it.
 * @param ctx - mounted filesystem.
 * @param root - trusted canonical workspace.
 * @param path - absolute or workspace-relative file path.
 * @param signal - call cancellation.
 * @param allowAbsent - permit tracked deletions for Git; language queries require saved files.
 * @returns canonical file identity, with no symlinks or outside-workspace targets.
 */
export async function workspaceFile(ctx: Context, root: WorkspaceRoot, path: string, signal: AbortSignal, allowAbsent = false): Promise<FsTarget> {
  if (path.length === 0 || path.includes('\0')) throw new RemoteError('gateway/bad-request', 'A file path is required.', {})
  const pathApi = root.path.startsWith('/') ? posix : win32
  const absolute = pathApi.resolve(root.path, path)
  const relative = pathApi.relative(root.path, absolute)
  if (relative === '' || relative === '..' || relative.startsWith(`..${pathApi.sep}`) || pathApi.isAbsolute(relative)) {
    throw new RemoteError('ide-host/outside-workspace', 'File is outside the Session workspace.', { path })
  }
  // Canonical containment alone would allow aliases that leave and later re-enter the workspace.
  // Inspect every lexical ancestor so Windows junction recursion and repository symlinks cannot alias results.
  const segments = relative.split(pathApi.sep)
  for (let depth = 1; depth <= segments.length; depth++) {
    const ancestor = await ctx.fs.lstat(pathApi.join(root.path, ...segments.slice(0, depth)), undefined, signal)
    if (ancestor?.type === 'symlink') throw new RemoteError('ide-host/outside-workspace', 'Symbolic links are not accepted by IDE queries.', { path })
  }
  const target = await ctx.fs.resolve(absolute, { signal })
  if (!ctx.fs.contains(root.target, target) || ctx.fs.processPath(target) === root.path) {
    throw new RemoteError('ide-host/outside-workspace', 'File is outside the Session workspace.', { path })
  }
  const entry = await ctx.fs.lstat(path, { cwd: root.path }, signal)
  if (entry === undefined) {
    if (allowAbsent) return target
    throw new RemoteError('ide-host/not-found', 'Save the file before querying it.', { path })
  }
  if (entry.type !== 'file') throw new RemoteError('ide-host/not-file', 'A regular saved file is required.', { path })
  const info = await ctx.fs.stat(target, signal)
  if (info?.type !== 'file') throw new RemoteError('ide-host/not-file', 'A regular saved file is required.', { path })
  // A bounded real read keeps read-authority enforcement with the composed filesystem provider.
  await ctx.fs.readByteRange(target, { offset: 0, length: 1 }, signal)
  return target
}

/** Enforce a byte cap on the complete JSON value, including metadata and escaped strings.
 * @param value - complete Remote result.
 * @param limit - inclusive UTF-8 byte cap.
 * @returns whether the complete serialized result fits.
 */
export function resultFits(value: object, limit: number): boolean {
  return Buffer.byteLength(JSON.stringify(value), 'utf8') <= limit
}
