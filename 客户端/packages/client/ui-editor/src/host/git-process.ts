/** Fixed-argv Git execution with Session confinement, bounded pipes and awaited process cleanup. */
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import { classifyRunnerFailure } from '@deepseek-ai/dsh-sandbox'
import type { ConfinedArgv } from '@deepseek-ai/dsh-sandbox'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { HostConfig } from './config.ts'
import { sourceCode } from './access.ts'
import type {} from './types.ts'

/** One fixed Git invocation's bounded output. */
export interface GitOutput {
  readonly stdout: string
  readonly exitCode: number
}

/** Disable repository filters for one IDE Git query.
 * @param ctx - same-world subprocess and confinement providers.
 * @param config - executable and resource bounds.
 * @param scope - trusted Session identity and workspace.
 * @param cwd - canonical workspace directory.
 * @param signal - cancellation for the complete query.
 * @returns a runner for Host-selected arguments under the current Session policy.
 */
export async function gitReadOnlyRunner(
  ctx: Context, config: HostConfig, scope: WorkspaceFileScope, cwd: string, signal: AbortSignal,
): Promise<(args: readonly string[], allowedExitCodes?: readonly number[]) => Promise<GitOutput>> {
  const configured = await gitCommand(ctx, config, scope, cwd,
    ['config', '--null', '--name-only', '--get-regexp', '^filter\\.'], signal, [0, 1])
  const overrides = filterConfigOverrides(configured.stdout)
  return (args, allowedExitCodes) => gitCommand(ctx, config, scope, cwd, [...overrides, ...args], signal, allowedExitCodes)
}

function filterConfigOverrides(keys: string): string[] {
  const drivers = new Set<string>()
  for (const key of keys.split('\0')) {
    if (key === '') continue
    const match = /^filter\.([a-z0-9._-]+)\.(?:clean|smudge|process|required)$/i.exec(key)
    if (match === null) throw new RemoteError('ide-git/failed', 'Git filter configuration could not be safely disabled.', { sourceCode: 'GIT_FILTER_CONFIG_INVALID' })
    drivers.add(match[1]!)
  }
  const args: string[] = []
  for (const driver of drivers) {
    for (const attribute of ['clean', 'smudge', 'process', 'required']) {
      args.push('-c', `filter.${driver}.${attribute}=${attribute === 'required' ? 'false' : ''}`)
    }
  }
  return args
}

/** Run one fixed Git command under its Session's current policy.
 * @param ctx - same-world subprocess and confinement providers.
 * @param config - executable, output limit and termination grace.
 * @param scope - trusted Session identity and workspace.
 * @param cwd - canonical workspace directory.
 * @param args - Host-selected command arguments and validated literal paths.
 * @param signal - cancellation for the complete query.
 * @param allowedExitCodes - accepted Git exit codes, defaulting to zero.
 * @param input - bounded Host-produced patch, tree entries or ref transaction on standard input.
 * @param writing - rechecks write authorization for a command that changes Git state.
 * @returns complete bounded stdout and the accepted exit code after subprocess cleanup.
 */
export async function gitCommand(
  ctx: Context, config: HostConfig, scope: WorkspaceFileScope, cwd: string,
  args: readonly string[], signal: AbortSignal, allowedExitCodes: readonly number[] = [0],
  input?: string, writing = false,
): Promise<GitOutput> {
  const session = ctx.sessions.get(scope.sessionId)
  if (session === undefined) throw new RemoteError('ide-git/session-unavailable', 'Open the Session before querying Git.', {})
  const policy = ctx.sandboxPolicy.resolve({ session })
  if (writing && (policy.mode === 'read-only' || session.header.cwd !== scope.workspaceRoot)) {
    throw new RemoteError('ide-host/denied', 'The Session does not authorize this Git write.', { sourceCode: 'GIT_WRITE_DENIED' })
  }
  let executable: string
  try {
    executable = await ctx.subprocess.resolveExecutable(config.gitExecutable, undefined, signal)
  } catch (error: unknown) {
    if (signal.aborted) throw error
    if (sourceCode(error) === 'SubprocessExecutableNotFoundError') {
      throw new RemoteError('ide-git/unavailable', 'Git is not installed in this execution environment.', {}, { cause: error })
    }
    throw error
  }
  const nullPath = cwd.startsWith('/') ? '/dev/null' : 'NUL'
  const argv = [executable, '--no-optional-locks', '--literal-pathspecs', '--no-pager', '--no-replace-objects',
    '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${nullPath}`, '-c', 'color.ui=false',
    '-c', 'core.quotePath=false', '-c', 'core.untrackedCache=false', '-c', 'maintenance.auto=false',
    '-c', 'gc.auto=0', '-c', 'protocol.allow=never', '-c', 'core.pager=cat',
    ...args]
  let confined: ConfinedArgv | undefined
  if (policy.mode !== 'danger-full-access') {
    const sandbox = ctx.get('sandbox')
    if (sandbox === undefined) throw new RemoteError('ide-host/denied', 'Session confinement is unavailable; Git was not launched.', { sourceCode: 'SANDBOX_UNAVAILABLE' })
    confined = await sandbox.confine(argv, { ...policy, mode: policy.mode }, signal)
  }
  signal.throwIfAborted()
  // The provider already scrubs credentials. Repository selectors and Git config injection need separate removal.
  const env: NodeJS.ProcessEnv = {}
  for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) env[key] = undefined
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
    'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_GRAFT_FILE', 'GIT_REPLACE_REF_BASE', 'GIT_ATTR_SOURCE']) env[key] = undefined
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: nullPath, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat', GIT_EXTERNAL_DIFF: undefined, GIT_NO_LAZY_FETCH: '1', GIT_LFS_SKIP_SMUDGE: '1',
    GIT_ATTR_NOSYSTEM: '1', LC_ALL: 'C', LANG: 'C',
  })
  if (writing && (ctx.sessions.get(scope.sessionId) !== session || ctx.sandboxPolicy.resolve({ session }).mode !== policy.mode)) {
    throw new RemoteError('ide-host/denied', 'Git write authorization changed before launch.', { sourceCode: 'GIT_WRITE_DENIED' })
  }
  const overflow = new AbortController()
  const child = ctx.subprocess.spawn({
    argv: confined?.argv ?? argv, cwd, env, signal: AbortSignal.any([signal, overflow.signal]),
    graceMs: config.gitGraceMs,
    stdio: { stdin: input === undefined ? 'ignore' : { data: input }, stdout: 'pipe', stderr: { maxBytes: config.gitMaxOutputBytes } },
  })
  try {
    const [output, outcome] = await Promise.allSettled([
      boundedStdout(child, config.gitMaxOutputBytes, overflow), child.done,
    ])
    signal.throwIfAborted()
    if (output.status === 'rejected') throw output.reason
    if (outcome.status === 'rejected') throw outcome.reason
    const stderr = child.collected.stderr?.readFrom(0)
    if (stderr?.lossy === true) throw new RemoteError('ide-host/too-large', 'Git output exceeds the configured limit.', { limit: config.gitMaxOutputBytes })
    const exitCode = outcome.value.exitCode
    if (exitCode === null || !allowedExitCodes.includes(exitCode)) {
      const text = stderr?.text ?? ''
      if (confined !== undefined && classifyRunnerFailure(exitCode, text, confined.runnerFailureRules) !== undefined) {
        throw new RemoteError('ide-host/denied', 'Session confinement could not start; Git was not retried unconfined.', { sourceCode: 'SANDBOX_UNAVAILABLE' })
      }
      if (confined?.denialSignatures.some(signature => text.toLowerCase().includes(signature.toLowerCase()))
        || /permission denied|access is denied|operation not permitted|detected dubious ownership/i.test(text)) {
        throw new RemoteError('ide-host/denied', 'Git access was refused under the current Session policy.', { sourceCode: 'GIT_PERMISSION_DENIED' })
      }
      if (text.includes('not a git repository') || text.includes('must be run in a work tree')) {
        throw new RemoteError('ide-git/not-repository', 'The Session workspace is not a Git worktree.', {})
      }
      throw new RemoteError('ide-git/failed', 'Git could not complete the requested operation.', { sourceCode: `GIT_EXIT_${exitCode ?? outcome.value.signal}` })
    }
    return { stdout: output.value, exitCode }
  } finally {
    child.terminate()
    await child.waitForExit()
  }
}

async function boundedStdout(child: SubprocessHandle, limit: number, overflow: AbortController): Promise<string> {
  if (child.stdout === undefined) throw new Error('Git stdout pipe was not created')
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const value of child.stdout) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value as Uint8Array)
    bytes += chunk.byteLength
    if (bytes > limit) {
      overflow.abort(new Error('Git output cap exceeded'))
      throw new RemoteError('ide-host/too-large', 'Git output exceeds the configured limit.', { limit })
    }
    chunks.push(chunk)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch (cause: unknown) {
    throw new RemoteError('ide-git/failed', 'Git returned non-UTF-8 paths or output.', { sourceCode: 'GIT_NOT_UTF8' }, { cause })
  }
}
