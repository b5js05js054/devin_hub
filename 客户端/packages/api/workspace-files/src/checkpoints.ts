/** Workspace-scoped previews and one-use confirmation of recorded file-tool writes. */
import { isUtf8 } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { posix, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TurnCheckpoint, WorkspaceChanges } from '@deepseek-ai/dsh-workspace-changes/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceFiles, WorkspaceFileScope } from './index.ts'
import type { CheckpointHistory, CheckpointImpact, CheckpointPreview, CheckpointResult, CheckpointToken } from './types.ts'

interface Step {
  path: string
  seq: number
  side: 'before' | 'after'
  index: number
  from: string
  to: string
  writer: SessionId
}
interface Plan {
  seq: number
  head: number
  source: WorkspaceChanges
  token: CheckpointToken
  steps: (Step & { expected: string; targetDigest: string })[]
  impacts: CheckpointImpact[]
}
interface Review {
  latestRequest?: CheckpointToken
  plan?: Plan
  applying?: boolean
  result?: CheckpointResult
  confirmed?: CheckpointToken
  /** A successful restore gives the historical content a new physical version. */
  adopted: Map<string, { actual: string; tip: string; historical: string }>
}

function failure(error: unknown): CheckpointImpact['action'] {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  if (code === 'workspace-file/stale-version' || code === 'workspace-file/not-found' || code === 'FS_STALE_VERSION' || code === 'FS_NOT_FOUND') return 'conflict'
  if (code === 'workspace-file/session-changed' || code === 'workspace-checkpoint/denied' || code === 'FS_SANDBOX_DENIED' || code === 'FS_PERMISSION_DENIED' || code === 'EACCES' || code === 'EPERM') return 'denied'
  if (code === 'workspace-file/not-regular-file' || code === 'workspace-file/too-large' || code === 'workspace-file/outside-workspace') return 'unsupported'
  return 'failed'
}

/** Owns a single outstanding preview and its most recent outcome per live Session. */
export class CheckpointRestores {
  private readonly reviews = new WeakMap<Session, Review>()
  private readonly running = new WeakSet<Session>()

  constructor(private readonly ctx: Context, private readonly files: WorkspaceFiles, private readonly maxEntries: number, private readonly maxBytes: number) {
    ctx.on('session/event', (session, event) => {
      if (event.type === 'turn/start') this.running.add(session)
      if (event.type === 'turn/end') this.running.delete(session)
    })
  }

  /** @param scope - header-derived Session scope. @returns retained checkpoints and the last attempted restore. */
  list(scope: WorkspaceFileScope): CheckpointHistory {
    const history = this.ctx.get('workspaceChanges')
    const session = this.ctx.get('sessions')?.get(scope.sessionId)
    const available = session !== undefined && history?.checkpoints !== undefined && history.checkpointText !== undefined
    const entries = available ? history.checkpoints!(scope.sessionId) : []
    const lastResult = session === undefined ? undefined : this.reviews.get(session)?.result
    return { available, checkpoints: entries.slice(-this.maxEntries).reverse().map(({ seq, time, turn, total }) => ({ seq, time, turn, files: total })),
      ...(lastResult === undefined ? {} : { lastResult }) }
  }

  private context(scope: WorkspaceFileScope) {
    const session = this.ctx.get('sessions')?.get(scope.sessionId)
    const history = this.ctx.get('workspaceChanges')
    if (!session || !history?.checkpoints || !history.checkpointText || !session.header.cwd || scope.workspaceRoot !== session.header.cwd) {
      throw new RemoteError('gateway/bad-request', 'Checkpoint history is unavailable for this Session.', {})
    }
    let review = this.reviews.get(session)
    if (!review) { review = { adopted: new Map() }; this.reviews.set(session, review) }
    return { session, review, source: history, history: history.checkpoints(scope.sessionId), text: history.checkpointText.bind(history, scope.sessionId) }
  }

  private steps(history: readonly TurnCheckpoint[], seq: number, adopted: Review['adopted']) {
    const start = history.findIndex(turn => turn.seq === seq)
    if (start < 0) throw new RemoteError('gateway/bad-request', 'Select an available checkpoint.', {})
    const steps = new Map<string, Step | CheckpointImpact>()
    let incomplete = false
    for (const turn of history.slice(start)) {
      if (turn.total !== turn.files.length) incomplete = true
      for (const [index, file] of turn.files.entries()) {
        const { path, writer, beforeVersion, afterVersion } = file
        const prev = steps.get(path)
        if (prev && 'action' in prev) continue
        if (!prev && steps.size >= this.maxEntries) { incomplete = true; continue }
        if (!writer || !beforeVersion || !afterVersion) { steps.set(path, { path, action: 'unsupported' }); continue }
        if (prev && prev.from !== beforeVersion) { steps.set(path, { path, action: 'conflict' }); continue }
        steps.set(path, { path, side: 'before', seq: prev?.seq ?? turn.seq, index: prev?.index ?? index, writer,
          from: afterVersion, to: prev?.to ?? beforeVersion })
      }
    }
    // A file rewound by an earlier confirmation can be absent from all later turns.
    // Its last observed after-image before the new selection is then its target.
    const pending = new Set([...adopted.keys()].filter(path => !steps.has(path)))
    for (let i = start - 1; i >= 0 && pending.size; i--) {
      const turn = history[i]!
      for (const [index, file] of turn.files.entries()) {
        if (!pending.delete(file.path)) continue
        if (adopted.get(file.path)?.historical === file.afterVersion) continue
        if (steps.size >= this.maxEntries) { incomplete = true; continue }
        if (!file.afterVersion || !file.writer) { steps.set(file.path, { path: file.path, action: 'unsupported' }); continue }
        steps.set(file.path, { path: file.path, seq: turn.seq, index, side: 'after', to: file.afterVersion,
          from: file.afterVersion, writer: file.writer })
      }
    }
    return { steps, incomplete }
  }

  private async current(scope: WorkspaceFileScope, path: string, signal: AbortSignal) {
    const fs = this.ctx.fs
    const root = await fs.resolve(scope.workspaceRoot, { signal })
    const rootPath = fs.processPath(root)
    const pathApi = rootPath.startsWith('/') ? posix : win32
    const absolute = pathApi.resolve(rootPath, path)
    const relative = pathApi.relative(rootPath, absolute)
    const target = await fs.resolve(path, { cwd: scope.workspaceRoot, signal })
    if (!relative || relative.startsWith('..' + pathApi.sep) || relative === '..' || pathApi.isAbsolute(relative)
        || fs.processPathFromHostPath(absolute) !== absolute || !fs.contains(root, target) || pathApi.relative(absolute, fs.processPath(target)) !== '') {
      throw new RemoteError('workspace-file/outside-workspace', 'The checkpoint file is outside its original workspace.', { path })
    }
    const file = await this.files.readBytes(scope, path, {}, signal)
    if ((await this.files.stat(scope, path, signal)).version !== file.version) {
      throw new RemoteError('workspace-file/stale-version', 'The file changed while reading its preview.', { path })
    }
    return file
  }

  /** @param scope - authorized Session scope.
   * @param seq - selected change announcement.
   * @param signal - read cancellation.
   * @returns the file impacts and a confirmation token only for a complete, applicable preview.
   */
  async preview(scope: WorkspaceFileScope, seq: number, signal: AbortSignal): Promise<CheckpointPreview> {
    const { session, history, review, source, text } = this.context(scope)
    if (review.applying) throw new RemoteError('gateway/bad-request', 'A restore is in progress.', {})
    const token = randomUUID() as CheckpointToken
    review.latestRequest = token
    delete review.plan
    const { steps, incomplete } = this.steps(history, seq, review.adopted)
    const impacts: CheckpointImpact[] = []
    const planned: Plan['steps'] = []
    for (const step of steps.values()) {
      signal.throwIfAborted()
      if ('action' in step) { impacts.push(step); continue }
      const { path, writer } = step
      try {
        const current = await this.current(scope, path, signal)
        const adopted = review.adopted.get(path)
        const confirmedHere = adopted?.actual === current.version && adopted.tip === step.from
        if (current.version !== step.from && !confirmedHere) {
          impacts.push({ path, writer, action: 'conflict' }); continue
        }
        const target = await text(step.seq, step.index, signal, step.side)
        if (target === undefined || Buffer.byteLength(target) > this.maxBytes || target.includes('\0')) {
          impacts.push({ path, writer, action: 'unsupported' }); continue
        }
        const targetBytes = Buffer.from(target)
        const live = Buffer.from(current.data)
        if (live.includes(0) || !isUtf8(live) || (live[0] === 0xef && live[1] === 0xbb && live[2] === 0xbf && !target.startsWith('\uFEFF'))) {
          impacts.push({ path, writer, action: 'unsupported' }); continue
        }
        const action = live.equals(targetBytes) ? 'unchanged' : 'restore'
        impacts.push({ path, writer, action, currentBytes: live.length, targetBytes: targetBytes.length })
        planned.push({ ...step, expected: current.version, targetDigest: createHash('sha256').update(targetBytes).digest('hex') })
      } catch (error: unknown) {
        signal.throwIfAborted()
        impacts.push({ path, writer, action: failure(error) })
      }
    }
    if (review.latestRequest !== token || this.ctx.get('workspaceChanges') !== source) {
      throw new RemoteError('gateway/bad-request', 'This preview was replaced. Preview again.', {})
    }
    const blocked = incomplete || planned.length !== impacts.length || this.running.has(session)
    if (blocked || !impacts.some(item => item.action === 'restore')) return { seq, incomplete: incomplete || this.running.has(session), files: impacts }
    const plan = { seq, head: history.at(-1)!.seq, source, token, steps: planned, impacts }
    review.plan = plan
    return { seq, incomplete, files: impacts, token: plan.token }
  }

  /** @param scope - authorized Session scope.
   * @param token - one-use preview identity.
   * @param signal - caller cancellation.
   * @returns the actual per-file outcome, retained for retries and reopening the UI.
   */
  async confirm(scope: WorkspaceFileScope, token: CheckpointToken, signal: AbortSignal): Promise<CheckpointResult> {
    const { session, review, text } = this.context(scope)
    if (review.confirmed === token && review.result) return review.result
    const plan = review.plan
    if (!plan || plan.token !== token || review.applying) throw new RemoteError('gateway/bad-request', 'This preview expired. Preview again.', {})
    delete review.plan
    review.applying = true
    const files = plan.impacts.map((item): CheckpointImpact => ({ ...item, action: 'skipped' }))
    let applied = 0
    let verifyingWrite = false
    let index = 0
    const checkScope = () => {
      signal.throwIfAborted()
      if (this.ctx.get('sessions')?.get(scope.sessionId) !== session || this.running.has(session)
          || this.ctx.get('workspaceChanges') !== plan.source || plan.source.checkpoints?.(scope.sessionId).at(-1)?.seq !== plan.head) {
        throw new RemoteError('workspace-file/stale-version', 'Workspace history changed. Preview again.', { path: '.' })
      }
      if (this.ctx.sandboxPolicy.resolve({ session }).mode === 'read-only') {
        throw new RemoteError('workspace-checkpoint/denied', 'This Session is read-only.', {})
      }
    }
    let status: CheckpointResult['status'] = 'applied'
    try {
      for (const [i, step] of plan.steps.entries()) {
        index = i
        checkScope()
        if ((await this.current(scope, step.path, signal)).version !== step.expected) {
          throw new RemoteError('workspace-file/stale-version', 'Checkpoint file changed.', { path: step.path })
        }
      }
      for (const [i, step] of plan.steps.entries()) {
        index = i
        const impact = plan.impacts[i]!
        if (impact.action === 'unchanged') { files[i] = impact; continue }
        const content = await text(step.seq, step.index, signal, step.side)
        if (content === undefined || createHash('sha256').update(content).digest('hex') !== step.targetDigest) {
          throw new RemoteError('workspace-file/stale-version', 'Checkpoint source changed after preview.', { path: step.path })
        }
        checkScope()
        const outcome = await this.files.write(scope, step.path, content, step.expected, signal)
        verifyingWrite = true
        const published = await this.current(scope, step.path, signal)
        if (published.version !== outcome.version || createHash('sha256').update(published.data).digest('hex') !== step.targetDigest) {
          throw new Error('The published checkpoint content could not be verified.')
        }
        verifyingWrite = false
        review.adopted.set(step.path, { actual: outcome.version, tip: step.from, historical: step.to })
        files[i] = { ...impact, action: 'restored' }
        applied++
      }
    } catch (error: unknown) {
      const action = verifyingWrite ? 'failed' : failure(error)
      files[index] = { ...files[index]!, action }
      status = applied === 0 ? 'blocked' : 'partial'
    } finally { delete review.applying }
    const result = { seq: plan.seq, status, files }
    review.confirmed = token
    review.result = result
    return result
  }
}
