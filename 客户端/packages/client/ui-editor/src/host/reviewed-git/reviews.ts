/** Short-lived, single-use review receipts owned by one IDE Git service. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import { principalOf, RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { resultFits } from '../access.ts'
import type { HostConfig } from '../config.ts'
import type { GitReviewPreview, GitReviewReceipt, GitReviewRequest } from '../types.ts'
import { blocked, diffFlags, digest, records, repository, requireDirectBranch, selection, versions } from './repository.ts'
import { commitSelected } from './commit.ts'

type Repo = Awaited<ReturnType<typeof repository>>
interface Pending {
  readonly scope: WorkspaceFileScope
  readonly peer: string | undefined
  readonly operation: GitReviewRequest
  readonly state: string
  readonly expires: number
}

function authorize(ctx: Context, scope: WorkspaceFileScope): void {
  const session = ctx.sessions.get(scope.sessionId)
  if (principalOf(ctx.invocation) || !session?.header.cwd || session.header.cwd !== scope.workspaceRoot
    || ctx.sandboxPolicy.resolve({ session }).mode === 'read-only') {
    throw new RemoteError('ide-host/denied', 'Only the owner of a writable Session may confirm Git operations.', { sourceCode: 'GIT_WRITE_DENIED' })
  }
}

function checkPatch(patch: string): void {
  const specialMode = /^(?:(?:old mode|new mode|new file mode|deleted file mode)|index [a-f0-9]+\.\.[a-f0-9]+) (?:120000|160000)$/m
  if (/^Binary files .* differ$/m.test(patch) || specialMode.test(patch)) blocked('unsupported-file')
}

async function filePatch(repo: Repo, request: Extract<GitReviewRequest, { paths: readonly string[] }>, config: HostConfig) {
  const { paths } = request
  const staged = request.kind === 'commit'
  const status = records((await repo.run(['status', '--porcelain=v1', '--no-renames', '--untracked-files=all', '-z', '--', ...paths])).stdout)
  const byPath = new Map(status.map(line => [line.slice(3), line.slice(0, 2)]))
  const patches: string[] = []
  let bytes = 0
  for (const path of paths) {
    const flags = byPath.get(path)
    if (!flags || (staged ? !/[AMD]/.test(flags[0]!) : !/[MD?]/.test(flags[1]!))) blocked('selection')
    const untracked = flags === '??'
    const args = untracked
      ? ['diff', '--no-index', ...diffFlags, '--', '/dev/null', path]
      : ['diff', ...diffFlags, ...(staged ? ['--cached'] : []), '--', path]
    const patch = (await repo.run(args, untracked ? [0, 1] : [0])).stdout
    if (!patch) blocked('unsupported-file')
    checkPatch(patch)
    bytes += Buffer.byteLength(patch)
    if (bytes > config.gitMaxResultBytes) throw new RemoteError('ide-host/too-large', 'The complete review exceeds the byte limit.', { limit: config.gitMaxResultBytes })
    patches.push(patch)
  }
  return patches.join('')
}

async function inspect(ctx: Context, scope: WorkspaceFileScope, operation: GitReviewRequest, config: HostConfig, signal: AbortSignal) {
  authorize(ctx, scope)
  const repo = await repository(ctx, scope, config, signal)
  const isProtected = (name: string) => config.gitProtectedBranches.some(protectedName => {
    const lower = name.toLowerCase(), prefix = protectedName.toLowerCase()
    return lower === prefix || lower.startsWith(prefix + '/')
  })
  let targetHead: string | null = null
  let paths: readonly string[] = []
  let patch = ''
  let files: (string | null)[] = []
  let author: string | null = null
  if (operation.kind === 'stage' || operation.kind === 'commit') {
    if (operation.kind === 'commit') {
      if (isProtected(repo.branch)) blocked('protected')
      const identity = await repo.run(['-c', 'user.useConfigOnly=true', 'var', 'GIT_AUTHOR_IDENT'], [0, 128])
      if (identity.exitCode !== 0) blocked('identity')
      author = identity.stdout.trimEnd().replace(/ \d+ [+-]\d{4}$/, '')
    }
    paths = operation.paths
    files = await versions(ctx, repo.root, paths, signal)
    patch = await filePatch(repo, operation, config)
  } else {
    if (isProtected(operation.branch)) blocked('protected')
    if (!repo.head || operation.branch === repo.branch) blocked('branch')
    await requireDirectBranch(ctx, repo.root, operation.branch, signal)
    const ref = 'refs/heads/' + operation.branch
    const target = await repo.run(['show-ref', '--verify', '--quiet', ref], [0, 1])
    if (operation.kind === 'create-branch') {
      if (target.exitCode === 0) blocked('exists')
    } else {
      if (target.exitCode !== 0) blocked('missing-branch')
      if ((await repo.run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none'])).stdout) blocked('dirty')
      targetHead = (await repo.run(['rev-parse', '--verify', ref + '^{commit}'])).stdout.trim()
      paths = records((await repo.run(['diff', '--no-renames', '--name-only', '-z', repo.head, targetHead, '--'])).stdout)
      if (paths.length > config.gitMaxEntries) blocked('selection')
      files = await versions(ctx, repo.root, paths, signal)
      patch = (await repo.run(['diff', ...diffFlags, repo.head, targetHead, '--'])).stdout
      checkPatch(patch)
    }
  }
  if (operation.kind === 'switch-branch') {
    const tracked = new Set(repo.entries.map(row => row.slice(row.indexOf('\t') + 1)))
    if (paths.some((path, index) => files[index] !== null && !tracked.has(path))) blocked('dirty')
  }
  const preview = { operation, workspace: repo.root.path, branch: repo.branch, head: repo.head, targetHead, paths, patch, author }
  const state = digest(JSON.stringify([repo.root.target.targetKey, preview, repo.index, files]))
  return { repo, preview, state }
}

/** Retains one-use ids and serializes this service's writes per canonical workspace. */
export class GitReviews {
  private readonly pending = new Map<string, Pending>()
  private readonly busy = new Set<string>()
  constructor(private readonly config: HostConfig) {}

  async preview(ctx: Context, scope: WorkspaceFileScope, request: GitReviewRequest, signal: AbortSignal): Promise<GitReviewPreview> {
    const operation = selection(request, this.config.gitMaxEntries)
    const { preview, state } = await inspect(ctx, scope, operation, this.config, signal)
    const id = randomUUID()
    const result = { id, ...preview }
    if (!resultFits(result, this.config.gitMaxResultBytes)) throw new RemoteError('ide-host/too-large', 'The complete review exceeds the byte limit.', { limit: this.config.gitMaxResultBytes })
    const now = Date.now()
    for (const [key, old] of this.pending) if (old.expires <= now || old.scope.sessionId === scope.sessionId && old.peer === ctx.invocation?.peer.id) this.pending.delete(key)
    if (this.pending.size >= 256) blocked('busy')
    this.pending.set(id, { scope, peer: ctx.invocation?.peer.id, operation, state, expires: now + this.config.gitReviewTtlMs })
    return result
  }

  cancel(ctx: Context, scope: WorkspaceFileScope, id: string): boolean {
    authorize(ctx, scope)
    const entry = this.pending.get(id)
    return entry?.scope.sessionId === scope.sessionId && entry.scope.workspaceRoot === scope.workspaceRoot
      && entry.peer === ctx.invocation?.peer.id && this.pending.delete(id)
  }

  async confirm(ctx: Context, scope: WorkspaceFileScope, id: string, signal: AbortSignal): Promise<GitReviewReceipt> {
    authorize(ctx, scope)
    const entry = this.pending.get(id)
    if (!entry || entry.scope.sessionId !== scope.sessionId || entry.scope.workspaceRoot !== scope.workspaceRoot || entry.peer !== ctx.invocation?.peer.id) {
      throw new RemoteError('ide-git/review-expired', 'Prepare a new review in this Session.', {})
    }
    this.pending.delete(id)
    if (entry.expires <= Date.now()) throw new RemoteError('ide-git/review-expired', 'Prepare a new review in this Session.', {})
    const root = await ctx.fs.resolve(scope.workspaceRoot, { signal })
    if (this.busy.has(root.targetKey)) blocked('busy')
    this.busy.add(root.targetKey)
    try {
      const { repo, preview, state } = await inspect(ctx, scope, entry.operation, this.config, signal)
      if (Date.now() >= entry.expires) throw new RemoteError('ide-git/review-expired', 'Prepare a new review in this Session.', {})
      if (state !== entry.state) throw new RemoteError('ide-git/review-stale', 'Git or a reviewed file changed. Review again.', {})
      authorize(ctx, scope)
      const { operation } = preview
      switch (operation.kind) {
        case 'stage':
          await repo.run(['apply', '--cached', '--whitespace=nowarn', '-'], [0], preview.patch, true)
          break
        case 'commit': {
          const commit = await commitSelected(repo.run, repo.branch, repo.head, repo.entries, operation.paths, operation.message)
          return { kind: operation.kind, commit }
        }
        case 'create-branch': {
          const ref = 'refs/heads/' + repo.branch
          await repo.run(['update-ref', '--stdin', '-m', 'IDE reviewed branch'], [0], 'verify ' + ref + ' ' + repo.head
            + '\ncreate refs/heads/' + operation.branch + ' ' + repo.head + '\n', true)
          break
        }
        case 'switch-branch':
          await repo.run(['switch', '--no-guess', '--no-overwrite-ignore', '--no-recurse-submodules', '--', operation.branch], [0], undefined, true)
          break
      }
      return { kind: operation.kind, commit: null }
    } finally {
      this.busy.delete(root.targetKey)
    }
  }
}
