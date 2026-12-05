/** Repository, index and file observations for owner-confirmed local Git operations. */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { workspaceFile, workspaceRoot, type WorkspaceRoot } from '../access.ts'
import type { HostConfig } from '../config.ts'
import { gitCommand } from '../git-process.ts'
import type { GitReviewRequest } from '../types.ts'

/** Refuse an operation with an actionable, localizable reason. */
export function blocked(reason: string): never {
  throw new RemoteError('ide-git/review-blocked', 'This Git operation cannot be reviewed safely.', { reason })
}

/** One stream in the confirmation digest. */
export function digest(value: string): string { return createHash('sha256').update(value).digest('hex') }

/** Git emits one NUL after each record. */
export function records(output: string): string[] { return output === '' ? [] : output.slice(0, -1).split('\0') }

/** Reject aliases, platform-special names and control characters before using a pathspec. */
export function checkPath(path: string): void {
  if (!path || /[\\:\0-\x1f\x7f]/.test(path) || path.split('/').some(p => !p || p === '.' || p === '..'
    || /^(?:\.git|git~1)$/i.test(p) || /[. ]$/.test(p))) blocked('path')
}

/** Only unambiguous local branch names may enter ref and checkout commands. */
export function checkBranch(name: string): void {
  if (!/^[a-z0-9][a-z0-9._/-]{0,150}$/i.test(name) || name.includes('..') || name.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || /\.lock$/i.test(part))
    || /^(?:head|refs|remotes|tags|origin)(?:\/|$)/i.test(name) || /^[0-9a-f]{40,64}$/i.test(name)) blocked('branch')
}

/** Validate and copy a wire request before reserving memory or starting Git. */
export function selection(input: GitReviewRequest, limit: number): GitReviewRequest {
  if (input.kind === 'create-branch' || input.kind === 'switch-branch') { checkBranch(input.branch); return { kind: input.kind, branch: input.branch } }
  if (input.kind !== 'stage' && input.kind !== 'commit') return blocked('operation')
  if (!input.paths.length || input.paths.length > limit) blocked('selection')
  const paths = [...input.paths].sort()
  if (new Set(paths).size !== paths.length) blocked('selection')
  for (const path of paths) checkPath(path)
  if (input.kind === 'stage') return { kind: 'stage', paths }
  if (!input.message.trim() || input.message.includes('\0') || Buffer.byteLength(input.message) > 8192) blocked('message')
  return { kind: 'commit', paths, message: input.message }
}

/** Fixed-argv runner. Writes repeat the current Session policy check immediately before spawn. */
export type Run = (args: string[], allowed?: number[], input?: string, write?: boolean) => Promise<{ stdout: string; exitCode: number }>

/** Reject administrative aliases before Git can use refs, reflogs, the index or its object store. */
async function checkMetadata(ctx: Context, root: WorkspaceRoot, maxEntries: number, signal: AbortSignal): Promise<void> {
  const cwd = root.path
  const admin = await ctx.fs.resolve('.git', { cwd, signal })
  const directories = [{ path: '.git', target: admin }]
  let count = 0
  while (directories.length) {
    const directory = directories.pop()!
    const entries = await ctx.fs.listDir(directory.target, signal)
    count += entries.length
    if (count > maxEntries) blocked('metadata-limit')
    for (const child of entries) {
      const path = directory.path + '/' + child.name
      const info = await ctx.fs.lstat(path, { cwd }, signal)
      if (!info || (info.type !== 'file' && info.type !== 'directory') || !ctx.fs.contains(admin, child.target)) blocked('repository')
      if (info.type === 'directory') directories.push({ path, target: child.target })
    }
  }
}

/** Check the named loose branch itself before Git resolves it. Packed and unborn branches have no loose file.
 * @param ctx - filesystem in the Git execution environment.
 * @param root - canonical workspace directory.
 * @param branch - validated local branch name without refs/heads/.
 * @param signal - caller lifetime.
 */
export async function requireDirectBranch(ctx: Context, root: WorkspaceRoot, branch: string, signal: AbortSignal): Promise<void> {
  const path = '.git/refs/heads/' + branch
  const info = await ctx.fs.lstat(path, { cwd: root.path }, signal)
  if (!info) return
  if (info.type !== 'file' || info.size === undefined || info.size > 66) blocked('branch')
  const target = await ctx.fs.resolve(path, { cwd: root.path, signal })
  const value = await ctx.fs.readByteRange(target, { offset: 0, length: 66 }, signal)
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})(?:\r?\n)?$/.test(new TextDecoder().decode(value))) blocked('branch')
}

/** The filesystem and Git subprocess must describe the same ordinary, workspace-rooted repository. */
export async function repository(ctx: Context, scope: WorkspaceFileScope, config: HostConfig, signal: AbortSignal) {
  const root = await workspaceRoot(ctx, scope, signal)
  if ((await ctx.fs.lstat('.git', { cwd: root.path }, signal))?.type !== 'directory') blocked('repository')
  await checkMetadata(ctx, root, config.gitReviewMaxMetadataEntries, signal)
  const run: Run = (args, allowed, input, write) => gitCommand(ctx, config, scope, root.path, args, signal, allowed, input, write)
  const [layout, settings] = await Promise.all([
    run(['rev-parse', '--is-inside-work-tree', '--show-prefix', '--git-dir', '--git-common-dir']),
    run(['config', '--null', '--no-includes', '--local', '--name-only', '--list']),
  ])
  if (layout.stdout.replaceAll('\r\n', '\n') !== 'true\n\n.git\n.git\n') blocked('repository')
  if (records(settings.stdout).some(key => /^(?:include(?:if)?\.|filter\.|extensions\.|core\.(?:worktree|splitindex|sparsecheckout|alternaterefscommand|attributesfile|excludesfile)|remote\..*\.promisor)/i.test(key))) blocked('configuration')
  const state = await Promise.all(['index.lock', 'commondir', 'worktrees', 'objects/info/alternates', 'objects/info/http-alternates', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer', 'BISECT_START', 'info/sparse-checkout'].map(path => ctx.fs.lstat('.git/' + path, { cwd: root.path }, signal)))
  if (state.some(Boolean)) blocked('in-progress')
  const [ref, tip, index, flags, configuration] = await Promise.all([
    run(['symbolic-ref', '--quiet', '--no-recurse', 'HEAD'], [0, 1]),
    run(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], [0, 1]),
    ctx.fs.lstat('.git/index', { cwd: root.path }, signal),
    run(['ls-files', '-v', '--stage', '-z']),
    ctx.fs.lstat('.git/config', { cwd: root.path }, signal),
  ])
  if (!ref.stdout.startsWith('refs/heads/')) blocked('detached')
  const branch = ref.stdout.trimEnd().slice(11)
  checkBranch(branch)
  await requireDirectBranch(ctx, root, branch, signal)
  if (index && index.type !== 'file') blocked('repository')
  const entries = records(flags.stdout)
  if (entries.some(row => !/^H (?:100644|100755|120000|160000) [a-f0-9]+ 0	/.test(row))) blocked('index')
  const head = tip.exitCode === 0 ? tip.stdout.trim() : null
  return { root, run, branch, head, index: [index?.version ?? null, configuration?.version ?? null, digest(flags.stdout)], entries }
}

/** Version each relevant saved path, including a tracked deletion observed as absent. */
export async function versions(ctx: Context, root: WorkspaceRoot, paths: readonly string[], signal: AbortSignal): Promise<(string | null)[]> {
  const result: (string | null)[] = []
  for (const path of paths) {
    checkPath(path)
    const target = await workspaceFile(ctx, root, path, signal, true)
    result.push((await ctx.fs.stat(target, signal))?.version ?? null)
  }
  return result
}

/** Explicit diff options also disable config-selected external and text conversion drivers. */
export const diffFlags = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--full-index', '--src-prefix=a/', '--dst-prefix=b/']
