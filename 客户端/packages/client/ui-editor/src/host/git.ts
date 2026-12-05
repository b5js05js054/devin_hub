/** Session-scoped Git inspection and explicitly reviewed writes. */
import { relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { GitReviewPreview, GitReviewReceipt, GitReviewRequest, IdeGitDiff, IdeGitEntry, IdeGitStatus } from './types.ts'
import { GitReviews } from './reviewed-git/reviews.ts'
import type { HostConfig } from './config.ts'
import { HostOperations, resultFits, workspaceFile, workspaceRoot } from './access.ts'
import { gitReadOnlyRunner } from './git-process.ts'

/** Git status, literal-path patches and one-use reviews in the selected workspace. */
export class IdeGit extends TypertRemoteService {
  static inject = ['fs', 'subprocess', 'sandboxPolicy', 'sessions']
  private readonly operations: HostOperations
  private readonly reviews: GitReviews

  constructor(ctx: Context, private readonly config: HostConfig) {
    super(ctx, 'ideGit')
    this.operations = new HostOperations(ctx)
    this.reviews = new GitReviews(config)
  }

  /** Prepare a read-only snapshot for an explicit owner gesture.
   * @param workspaceFileScope - Session resolved by the Gateway.
   * @param request - selected paths, commit message or local branch.
   * @param signal - caller lifetime.
   * @returns the exact proposed change and a short-lived confirmation id.
   */
  @Remote
  preview(workspaceFileScope: WorkspaceFileScope, request: GitReviewRequest, signal: AbortSignal): Promise<GitReviewPreview> {
    return this.operations.run(signal, this.config.gitReviewTimeoutMs, s => this.reviews.preview(this.ctx, workspaceFileScope, request, s))
  }

  /** Revoke a review for the current owner and Session.
   * @param workspaceFileScope - Session lookup.
   * @param id - id issued to this connection.
   * @param signal - caller lifetime.
   * @returns true if the review was pending.
   */
  @Remote
  cancelReview(workspaceFileScope: WorkspaceFileScope, id: string, signal: AbortSignal): boolean {
    signal.throwIfAborted()
    return this.reviews.cancel(this.ctx, workspaceFileScope, id)
  }

  /** Apply the saved proposal once, after checking its authority and freshness again.
   * @param workspaceFileScope - Session resolved by the Gateway.
   * @param id - one-use confirmation id from the same owner connection and Session.
   * @param signal - caller lifetime.
   * @returns the completed operation or a typed failure.
   */
  @Remote
  confirm(workspaceFileScope: WorkspaceFileScope, id: string, signal: AbortSignal): Promise<GitReviewReceipt> {
    return this.operations.run(signal, this.config.gitReviewTimeoutMs, s => this.reviews.confirm(this.ctx, workspaceFileScope, id, s))
  }

  /** Inspect changed files strictly inside the selected Session workspace.
   * @param workspaceFileScope - existing session-owned lookup; never a browser-supplied root.
   * @param signal - carrier cancellation.
   * @returns bounded branch and staged/unstaged/untracked metadata, never file contents.
   */
  @Remote
  status(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<IdeGitStatus> {
    return this.operations.run(signal, this.config.gitTimeoutMs, async (signal) => {
      const root = await workspaceRoot(this.ctx, workspaceFileScope, signal)
      const run = await gitReadOnlyRunner(this.ctx, this.config, workspaceFileScope, root.path, signal)
      await run(['rev-parse', '--is-inside-work-tree'])
      const head = await run(['symbolic-ref', '--quiet', '--short', 'HEAD'], [0, 1])
      const output = await run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all', '--', '.'])
      // Porcelain v1 normally returns repo-root-relative names. Ask Git for only the prefix,
      // never the parent repository root, then remove that trusted prefix from each name.
      const prefix = (await run(['rev-parse', '--show-prefix'])).stdout.replace(/\r?\n$/, '')
      const result: { branch: string | null; detached: boolean; entries: IdeGitEntry[]; truncated: boolean } = {
        branch: head.exitCode === 1 ? null : head.stdout.replace(/\r?\n$/, ''),
        detached: head.exitCode === 1, entries: [], truncated: false,
      }
      if (!resultFits(result, this.config.gitMaxResultBytes)) throw new RemoteError('ide-host/too-large', 'Git metadata exceeds the result limit.', { limit: this.config.gitMaxResultBytes })
      for (const record of output.stdout.split('\0')) {
        if (record === '') continue
        if (record.length < 4 || record[2] !== ' ') throw new RemoteError('ide-git/failed', 'Git returned invalid status metadata.', { sourceCode: 'GIT_INVALID_STATUS' })
        const repoPath = record.slice(3)
        if (!repoPath.startsWith(prefix)) { result.truncated = true; continue }
        const path = repoPath.slice(prefix.length)
        if (path === '' || path.split('/').some(segment => segment === '..' || segment === '.')) { result.truncated = true; continue }
        if (result.entries.length >= this.config.gitMaxEntries) { result.truncated = true; continue }
        try {
          await workspaceFile(this.ctx, root, path, signal, true)
        } catch (error: unknown) {
          if (typeof error === 'object' && error !== null && 'code' in error
            && (error.code === 'ide-host/outside-workspace' || error.code === 'ide-host/not-file')) { result.truncated = true; continue }
          throw error
        }
        const entry = { path, indexStatus: record[0]!, worktreeStatus: record[1]!, untracked: record.startsWith('??') }
        const candidate = { ...result, entries: [...result.entries, entry], truncated: false }
        if (!resultFits(candidate, this.config.gitMaxResultBytes)) { result.truncated = true; continue }
        result.entries.push(entry)
      }
      return result
    })
  }

  /** Read one index or worktree patch with literal pathspecs and no external/textconv execution.
   * @param workspaceFileScope - trusted session-owned workspace lookup.
   * @param path - workspace-relative or absolute file path; deleted tracked files are accepted.
   * @param staged - true compares HEAD to index; false compares index to saved worktree bytes.
   * @param signal - carrier cancellation.
   * @returns complete text patch or explicit binary metadata; over-limit patches fail, never truncate.
   */
  @Remote
  diff(workspaceFileScope: WorkspaceFileScope, path: string, staged: boolean, signal: AbortSignal): Promise<IdeGitDiff> {
    return this.operations.run(signal, this.config.gitTimeoutMs, async (signal) => {
      if (typeof staged !== 'boolean') throw new RemoteError('gateway/bad-request', 'staged must be boolean.', {})
      const root = await workspaceRoot(this.ctx, workspaceFileScope, signal)
      const target = await workspaceFile(this.ctx, root, path, signal, true)
      const localPath = relative(root.path, this.ctx.fs.processPath(target)).replaceAll('\\', '/')
      const run = await gitReadOnlyRunner(this.ctx, this.config, workspaceFileScope, root.path, signal)
      const { stdout } = await run([
        'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--no-relative',
        '--ignore-submodules=all', '--src-prefix=a/', '--dst-prefix=b/', '--unified=3',
        ...(staged ? ['--cached'] : []), '--', localPath,
      ])
      const binary = /^Binary files .* differ$/m.test(stdout)
      const result: IdeGitDiff = { path: localPath, staged, kind: binary ? 'binary' : 'text', patch: binary ? '' : stdout }
      if (!resultFits(result, this.config.gitMaxResultBytes)) throw new RemoteError('ide-host/too-large', 'Patch exceeds the result limit.', { limit: this.config.gitMaxResultBytes })
      return result
    })
  }
}
