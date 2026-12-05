/** Bounded Git changes and private, child-owned review artifacts. */
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SpillStore } from '@deepseek-ai/dsh-spill'
import type { IsolationRecord } from './isolation-state.ts'
import { REVIEW_ITEMS, type TestRun } from './review-evidence.ts'

interface FileChange {
  path: string
  kind: 'added' | 'modified' | 'deleted' | 'untracked' | 'type-changed' | 'other'
  basis?: 'index'
  patch?: string
  omitted?: 'binary' | 'size-limit' | 'non-regular' | 'unavailable'
}

/** Contents intentionally omitted for unknown or oversized results remain in the retained checkout. */
export interface ReviewChanges {
  status: 'complete' | 'partial' | 'unavailable'
  files: FileChange[]
  unpreviewedUntracked: number
}

type Git = (args: string[], allowedExitCodes?: number[]) => Promise<string>
const diffOptions = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--ignore-submodules=all']

function safePath(path: string) {
  return path !== '' && !isAbsolute(path) && !path.includes('\\') && !path.includes('�')
    && !path.split('/').some(part => part === '' || part === '.' || part === '..' || part.toLowerCase() === '.git')
}

/**
 * Compare the allocated baseline with this verified checkout. Untracked content requires a successful child write.
 * @param ctx - mounted filesystem used for regular-file and containment checks.
 * @param record - checkout identity verified before inspection.
 * @param writes - checkout-relative paths from this child's successful file tools.
 * @param git - bounded, confined Git argv in this checkout with filters disabled.
 * @param limit - maximum bytes in a preview or retained patch set.
 * @param signal - deadline shared by all preview operations.
 * @returns bounded changes and explicit omission reasons.
 */
export async function collectChanges(ctx: Context, record: IsolationRecord, writes: readonly string[], git: Git,
  limit: number, signal: AbortSignal): Promise<ReviewChanges> {
  const root = await ctx.fs.resolve(record.path, { signal })
  const diff = ['--literal-pathspecs', 'diff', ...diffOptions]
  const raw = await git([...diff, '--raw', '-z', record.baseCommit, '--'])
  const others = await git(['ls-files', '-z', '--others', '--exclude-standard', '--'])
  const names = others.split('\0').filter(Boolean)
  const attested = new Set(writes)
  const untracked = names.filter(path => attested.has(path))
  const changes: ReviewChanges = { status: 'complete', files: [], unpreviewedUntracked: names.length - untracked.length }
  if (changes.unpreviewedUntracked) changes.status = 'partial'
  const unstaged = new Set((await git([...diff, '--name-only', '-z', '--'])).split('\0').filter(Boolean))
  const indexRaw = unstaged.size > 0 ? await git([...diff, '--cached', '--raw', '-z', record.baseCommit, '--']) : ''
  let bytes = 0
  const add = async (file: FileChange, regularMode: boolean) => {
    if (changes.files.length >= REVIEW_ITEMS || !safePath(file.path)) { changes.status = 'partial'; return }
    changes.files.push(file)
    try {
      signal.throwIfAborted()
      const fromIndex = file.basis === 'index'
      const info = fromIndex ? undefined : await ctx.fs.lstat(file.path, { cwd: record.path }, signal)
      if (!regularMode || (!fromIndex && file.kind !== 'deleted' && info?.type !== 'file')) file.omitted = 'non-regular'
      else if (bytes + (info?.size ?? 0) > limit && file.kind === 'untracked') file.omitted = 'size-limit'
      else {
        const target = fromIndex ? root : await ctx.fs.resolve(file.path, { cwd: record.path, signal })
        if (!ctx.fs.contains(root, target)) file.omitted = 'non-regular'
        else {
          const patch = file.kind === 'untracked'
            ? await git([...diff, '--no-index', '--', '/dev/null', file.path], [0, 1])
            : await git([...diff, ...fromIndex ? ['--cached'] : [], record.baseCommit, '--', file.path])
          if (patch.includes('\0') || patch.includes('�') || /^Binary files .+ differ$/mu.test(patch)) file.omitted = 'binary'
          else if (bytes + Buffer.byteLength(patch) > limit) file.omitted = 'size-limit'
          else { file.patch = patch; bytes += Buffer.byteLength(patch) }
        }
      }
    } catch (error) {
      file.omitted = error instanceof Error && error.message === 'worktree command output exceeds maxOutputBytes' ? 'size-limit' : 'unavailable'
    }
    if (file.omitted !== undefined) changes.status = 'partial'
  }
  const kinds: Record<string, FileChange['kind'] | undefined> = { A: 'added', D: 'deleted', M: 'modified', T: 'type-changed' }
  for (const [listing, basis] of [[raw, undefined], [indexRaw, 'index']] as const) {
    const fields = listing.split('\0')
    for (let i = 0; i < fields.length - 1; i += 2) {
      const path = fields[i + 1]
      if (!path) throw new Error('missing Git path')
      if (basis === 'index' && !unstaged.has(path)) continue
      const header = /^:(\d{6}) (\d{6}) [a-f0-9]+ [a-f0-9]+ ([ADMTUX])$/u.exec(fields[i] ?? '')
      if (header === null) throw new Error('unrecognized Git raw diff')
      const regularMode = [header[1], header[2]].every(mode => mode === '000000' || mode?.startsWith('100'))
      await add({ path, kind: kinds[header[3] ?? ''] ?? 'other', ...basis && { basis } }, regularMode)
    }
  }
  for (const path of untracked) await add({ path, kind: 'untracked' }, true)
  return changes
}

/**
 * Save only a whole, byte-bounded report. The diagnostic carries its location and retrieval instructions.
 * @param store - optional session-private text artifact store.
 * @param record - final checkout and cleanup facts.
 * @param stopReason - host-reported terminal reason for the child.
 * @param changes - Git results captured before delivery.
 * @param runs - recognized test jobs with their last host-reported outcome.
 * @param omittedTests - recognized jobs beyond the evidence count limit.
 * @param limit - UTF-8 budget for the complete serialized artifact.
 * @returns diagnostic reference, or the reason no artifact was saved.
 */
export async function saveReview(store: SpillStore | undefined, record: IsolationRecord, stopReason: string,
  changes: ReviewChanges, runs: readonly TestRun[], omittedTests: number, limit: number): Promise<string> {
  if (store === undefined) return 'Worktree review unavailable: private spill storage is not mounted.'
  const { owner, path, branch, baseCommit, status } = record
  const report = { version: 1, owner, stopReason, checkout: { path, branch, baseCommit, status },
    changes, tests: { status: runs.length || omittedTests ? 'recorded' : 'none-recorded', runs: [...runs], omitted: omittedTests } }
  const serialize = () => JSON.stringify(report, null, 2) + '\n'
  let content = serialize()
  while (Buffer.byteLength(content) > limit && changes.files.length) {
    changes.status = 'partial'
    const file = changes.files.findLast(entry => entry.patch !== undefined)
    if (file === undefined) changes.files.pop()
    else { delete file.patch; file.omitted = 'size-limit' }
    content = serialize()
  }
  while (Buffer.byteLength(content) > limit && report.tests.runs.length) {
    report.tests.runs.pop()
    report.tests.omitted++
    content = serialize()
  }
  if (Buffer.byteLength(content) > limit) return 'Worktree review unavailable: report metadata exceeds maxOutputBytes.'
  try {
    const ref = await store.saveText({ owner: { sessionId: owner }, source: { kind: 'session-reference', sessionId: owner, label: 'Worktree review' },
      suggestedName: 'worktree-review.json', content })
    return 'Worktree review: ' + JSON.stringify(ref)
  } catch (error) {
    // Store failures can contain paths and raw provider details. Keep the checkout location in the separate account.
    void error
    return 'Worktree review unavailable: private spill storage could not save the report.'
  }
}
