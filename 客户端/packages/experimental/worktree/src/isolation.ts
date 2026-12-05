/** Optional local-child checkout ownership, conservative cleanup, and cold restore. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, SessionStartSource } from '@deepseek-ai/dsh-agent'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import { deadline } from '@deepseek-ai/dsh-timeout'
import { isolationProjection } from './isolation-state.ts'
import type { IsolationRecord } from './isolation-state.ts'
import { filterOverrides, runCommand } from './process.ts'
import type { ProcessConfig } from './process.ts'
import { collectChanges, saveReview, type ReviewChanges } from './review.ts'
import type { CreatedWorktree } from './types.ts'

interface IsolationConfig extends ProcessConfig {
  readonly gitCommand: string
  readonly providers: readonly string[]
}

interface Finalization {
  record: IsolationRecord
  durable: boolean
  changes: ReviewChanges
}

/** Keep the review locator intact under SubagentResult.diagnostic's UTF-8 limit. */
function reviewDiagnostic(account: string, review: string, prior?: string): string {
  const limit = 4_096
  const original = [prior, account, review].filter(Boolean).join('\n')
  if (Buffer.byteLength(original) <= limit) return original
  const suffix = '\n[diagnostic truncated]'
  const reference = Buffer.byteLength(review + suffix) < limit ? review : 'Worktree review unavailable: locator exceeds diagnostic limit.'
  const detail = Buffer.from([account, prior].filter(Boolean).join('\n'))
  const budget = limit - Buffer.byteLength(reference + '\n' + suffix)
  const prefix = new TextDecoder().decode(detail.subarray(0, budget), { stream: true })
  return reference + '\n' + prefix + suffix
}

/** The continuation manager preserves actionable admission errors for the caller. */
function cannotResume(message: string): SubagentError {
  return new SubagentError(message, 'NOT_RESUMABLE')
}

/** Install experimental behavior without changing the manual creation operation. */
export class WorktreeIsolation {
  private readonly projections: SessionProjectionRegistry
  private readonly finalizations = new WeakMap<Session, Finalization>()

  constructor(
    private readonly ctx: Context,
    private readonly config: IsolationConfig,
    private readonly signal: AbortSignal,
    private readonly create: (agent: Agent, signal?: AbortSignal) => Promise<CreatedWorktree>,
  ) {
    const projections = ctx.get('sessionProjections')
    if (projections === undefined) throw new Error('worktree isolation requires sessionProjections')
    this.projections = projections
    projections.register(isolationProjection)
    ctx.on('agent/created', async ({ agent, source, signal }) => {
      await this.initialize(agent, source, signal)
      return undefined
    })
    // Root-owned: the child's scope has already unwound when results finalize.
    ctx.on('subagent/result', async (info, next) => {
      const result = await next()
      if (info.session === undefined) return result
      const state = this.state(info.session)
      const finalization = this.finalizations.get(info.session)
      const record = finalization?.record ?? state.record
      if (record === null) return result
      const account = finalization?.durable === false
        ? `Subagent worktree ${record.status}: ${record.path}; branch ${record.branch}. Lifecycle durability failed, so cold resume is not confirmed. ${record.reason}. No automatic merge was performed.`
        : `Subagent worktree ${record.status}: ${record.path}; branch ${record.branch}. ${record.reason}. No automatic merge was performed.`
      const evidence = state.evidence
      const review = await saveReview(ctx.get('spillStore'), record, result.stopReason,
        finalization?.changes ?? { status: 'unavailable', files: [], unpreviewedUntracked: 0 },
        evidence.tests, evidence.omittedTests, this.config.maxOutputBytes)
      return { ...result, diagnostic: reviewDiagnostic(account, review, result.diagnostic) }
    })
  }

  private state(session: Session) {
    const state = this.projections.stateOf(session, 'worktreeIsolation')
    if (state === undefined) throw new Error('worktree isolation projection is unavailable')
    if (state.invalid) throw cannotResume('worktree isolation state is damaged; checkout execution was refused')
    return state
  }

  private async initialize(agent: Agent, source: SessionStartSource, signal?: AbortSignal): Promise<void> {
    const state = this.state(agent.session)
    const previous = state.record
    if (previous === null && (state.provider === null || !this.config.providers.includes(state.provider))) return
    const policy = this.ctx.sandboxPolicy.resolve({ session: agent.session })
    let record: IsolationRecord
    if (previous !== null) {
      if (previous.status === 'removed') throw cannotResume(`Subagent worktree was removed: ${previous.path}; branch ${previous.branch}. Start a new child rather than resuming this checkout.`)
      await this.verify(previous, policy, signal ?? this.signal)
      await this.ctx.workingDirectory.set(agent, previous.path, signal)
      record = { ...previous, status: 'active', reason: 'restored existing checkout' }
    } else {
      if (source !== 'startup') throw cannotResume('Subagent has no durable isolated worktree; start a new child to opt in')
      const created = await this.create(agent, signal)
      try {
        const gitDirectory = await this.gitDirectory(created.path, policy, signal ?? this.signal)
        record = { version: 1, owner: agent.id, ...created, gitDirectory, status: 'active', reason: 'created from committed baseline' }
      } catch (error) {
        throw new Error(`Could not identify isolated worktree ${created.branch} at ${created.path}. The checkout and branch are retained. ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
    }
    await this.record(agent.session, record)
    // AgentLoop stops and drains the driver before unwinding these effects.
    // Use the service context, not the already-closing child context.
    agent.ctx.effect(() => async () => { await this.finish(agent.session, record) }, 'worktree.isolatedCheckout()')
  }

  private async record(session: Session, record: IsolationRecord): Promise<boolean> {
    appendPluginRecord(session, 'plugin:worktree/isolation', record)
    const sessions = this.ctx.get('sessions')
    if (sessions === undefined) throw new Error('worktree isolation requires the Session store for durable lifecycle records')
    if (!await sessions.flush(session)) throw new Error('no Session durability listener accepted the lifecycle record')
    return true
  }

  private async git(path: string, args: string[], policy: SandboxExecutionPolicy, signal = this.signal,
    env: NodeJS.ProcessEnv = {}, allowedExitCodes: readonly number[] = [0]) {
    return runCommand(this.ctx, this.config, policy, path,
      [this.config.gitCommand, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], signal, allowedExitCodes, env)
  }

  private async gitDirectory(path: string, policy: SandboxExecutionPolicy, signal: AbortSignal): Promise<string> {
    const output = await this.git(path, ['rev-parse', '--absolute-git-dir'], policy, signal)
    const target = await this.ctx.fs.resolve(output.stdout.trim(), { cwd: path, signal })
    return this.ctx.fs.processPath(target)
  }

  private async verify(record: IsolationRecord, policy: SandboxExecutionPolicy, signal: AbortSignal): Promise<void> {
    const info = await this.ctx.fs.lstat(record.path, undefined, signal)
    if (info?.type !== 'directory') throw cannotResume(`Subagent worktree is missing or replaced: ${record.path}; branch ${record.branch}`)
    const target = await this.ctx.fs.resolve(record.path, { signal })
    if (this.ctx.fs.processPath(target) !== record.path) throw cannotResume(`Subagent worktree path changed identity: ${record.path}`)
    if (await this.gitDirectory(record.path, policy, signal) !== record.gitDirectory) throw cannotResume(`Subagent worktree registration changed: ${record.path}`)
    const branch = await this.git(record.path, ['symbolic-ref', 'HEAD'], policy, signal)
    if (branch.stdout.trim() !== `refs/heads/${record.branch}`) throw cannotResume(`Subagent worktree branch changed: ${record.path}; expected ${record.branch}`)
  }

  private async finish(session: Session, initial: IsolationRecord): Promise<void> {
    let record: IsolationRecord = { ...initial, status: 'retained', reason: 'cleanup could not establish a safe deletion' }
    let changes: ReviewChanges = { status: 'unavailable', files: [], unpreviewedUntracked: 0 }
    try {
      const policy = this.ctx.sandboxPolicy.resolve({ session })
      await this.verify(initial, policy, this.signal)
      const head = await this.git(initial.path, ['rev-parse', '--verify', 'HEAD'], policy)
      const filters = await this.git(initial.path, ['config', '--null', '--name-only', '--get-regexp', '^filter\\.'], policy, this.signal, {}, [0, 1])
      const overrides = filterOverrides(filters.stdout)
      const status = await this.git(initial.path, ['status', '--porcelain=v1', '--untracked-files=all', '--ignored'], policy, this.signal, overrides)
      if (head.stdout.trim() !== initial.baseCommit) record = { ...record, reason: 'new commits' }
      else if (status.stdout.length !== 0) record = { ...record, reason: 'checkout contains changed, untracked, or ignored files' }
      else {
        // No force: Git must also reject a concurrent edit or a locked checkout.
        await this.git(initial.repositoryRoot, ['worktree', 'remove', '--', initial.path], policy, this.signal, overrides)
        record = { ...initial, status: 'removed', reason: 'empty' }
        changes = { status: 'complete', files: [], unpreviewedUntracked: 0 }
        try {
          // Compare-and-delete only our unchanged branch, never a repointed ref.
          await this.git(initial.repositoryRoot, ['update-ref', '-d', `refs/heads/${initial.branch}`, initial.baseCommit], policy)
        } catch (error) {
          record = { ...record, reason: `empty checkout removed; branch deletion refused: ${error instanceof Error ? error.message : String(error)}` }
        }
      }
      if (record.status === 'retained' && this.ctx.get('spillStore') !== undefined) {
        using timeout = deadline(this.signal, this.config.timeoutMs, 'WORKTREE_REVIEW_TIMEOUT')
        const git = async (args: string[], codes?: number[]) =>
          (await this.git(initial.path, args, policy, timeout.signal, overrides, codes)).stdout
        try {
          changes = await collectChanges(this.ctx, record, this.state(session).evidence.writes,
            git, this.config.maxOutputBytes, timeout.signal)
        } catch (error) {
          // A refused or oversized listing leaves the retained checkout available for manual inspection.
          void error
        }
      }
    } catch (error) {
      record = { ...record, reason: `cleanup refused: ${error instanceof Error ? error.message : String(error)}` }
    }
    const finalization: Finalization = { record, durable: false, changes }
    this.finalizations.set(session, finalization)
    try {
      finalization.durable = await this.record(session, record)
    } catch (error) {
      // Files are never forced away to compensate for a durability failure.
      this.ctx.logger.warn(`worktree lifecycle could not be flushed for ${record.path}; branch ${record.branch}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
