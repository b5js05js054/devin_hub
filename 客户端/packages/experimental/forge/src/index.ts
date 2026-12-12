/** Optional code-host registry; commands preserve the calling Session's sandbox and managed subprocess lifetime. */
import { Context, Service } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-working-directory'
import { deadline } from '@deepseek-ai/dsh-timeout'
import type { ForgeCommandResult, ForgeLocal, ForgeProvider, ForgeRef, ForgeRunner, ForgeSnapshot, ForgeWrite } from './types.ts'
export type * from './types.ts'

/** Bounded code-host command limits; external writes require a separate opt-in. */
export interface Config { timeoutMs: number; graceMs: number; maxOutputBytes: number; allowWrites: boolean; gitCommand: string }
/** A typed refusal or unknown external write outcome; callers never retry automatically. */
export class ForgeError extends HarnessError {
  constructor(code: string, message: string, options?: ErrorOptions) { super(message, code); this.name = 'ForgeError'; if (options !== undefined) this.cause = options.cause }
}
declare module '@deepseek-ai/cordis' { interface Context { forge: ForgeRegistry } }

/** Owns provider contributions; loading performs no login, network read or write. */
export class ForgeRegistry extends Service {
  static inject = ['subprocess', 'sandbox', 'sandboxPolicy', 'workingDirectory']
  static Config: schema<Config> = schema.object({
    timeoutMs: schema.natural().min(1).max(2_147_483_647).default(30_000),
    graceMs: schema.natural().min(1).default(3000), maxOutputBytes: schema.natural().min(1024).default(1024 * 1024),
    allowWrites: schema.boolean().default(false), gitCommand: schema.string().default('git'),
  })
  private readonly entries = new Map<string, ForgeProvider>()
  private readonly lifetime = new AbortController()
  private readonly pending = new Set<Promise<unknown>>()

  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'forge')
    ctx.effect(() => async () => { this.lifetime.abort(new Error('Forge disposed')); await Promise.allSettled(this.pending) }, 'forge.operations')
  }

  /** @returns current public code-host family metadata, never CLI or credentials. */
  providers(): readonly Pick<ForgeProvider, 'id' | 'label' | 'hosts'>[] {
    return [...this.entries.values()].map(({ id, label, hosts }) => ({ id, label, hosts: [...hosts] }))
  }

  /** @param provider - adapter with explicit served hosts. @returns idempotent unregister callback. */
  register(provider: ForgeProvider): () => void {
    if (this.entries.has(provider.id)) throw new TypeError(`Forge provider already registered: ${provider.id}`)
    for (const present of this.entries.values()) {
      if (present.hosts.some(host => provider.hosts.includes(host))) throw new TypeError('Forge providers may not claim the same host.')
    }
    const dispose = this.ctx.effect(() => { this.entries.set(provider.id, provider); return () => { if (this.entries.get(provider.id) === provider) this.entries.delete(provider.id) } }, 'forge.provider')
    return () => { void dispose() }
  }

  /** @param url - user-supplied change-request URL. @returns reference from one current provider; rejects unsupported hosts. */
  resolve(url: string): ForgeRef {
    for (const provider of this.entries.values()) { const ref = provider.parse(url); if (ref !== undefined) return ref }
    throw new ForgeError('FORGE_UNSUPPORTED', 'No configured provider serves this change-request URL.')
  }

  /** @param agent - exact Session owner. @param url - HTTPS change-request URL. @param signal - cancellation. @returns a verified read of PR or MR details. */
  read(agent: Agent, url: string, signal: AbortSignal): Promise<ForgeSnapshot> {
    const ref = this.resolve(url)
    const provider = this.provider(ref.forge)
    return this.track(async control => {
      const value = await provider.read(ref, this.runner(agent, control), control)
      if (this.entries.get(ref.forge) !== provider) throw new ForgeError('FORGE_UNAVAILABLE', 'The code-host provider was removed during this read.')
      if (Buffer.byteLength(JSON.stringify(value)) > this.config.maxOutputBytes) throw new ForgeError('FORGE_OUTPUT_LIMIT', 'The complete code-host response exceeds maxOutputBytes.')
      return value
    }, signal)
  }

  /** @param agent - exact Session owner. @param ref - current provider reference. @param action - explicit human action and expected head. @param signal - cancellation. @returns after acceptance; transport failures may have unknown effects. */
  write(agent: Agent, ref: ForgeRef, action: ForgeWrite, signal: AbortSignal): Promise<void> {
    if (!this.config.allowWrites) return Promise.reject(new ForgeError('FORGE_WRITE_DISABLED', 'Code-host writes are disabled. Enable allowWrites only for explicit review actions.'))
    const verified = this.resolve(ref.url)
    const provider = this.provider(verified.forge)
    return this.track(async control => {
      const run = this.runner(agent, control)
      const current = await provider.read(verified, run, control)
      if (current.head !== action.expectedHead) throw new ForgeError('FORGE_STALE', 'The change-request head changed. Refresh before writing.')
      await provider.write(verified, action, run, control)
    }, signal)
  }

  /** @param agent - Session selecting a local directory. @param signal - cancellation. @returns local branch, status and working-tree diff without changing files. */
  local(agent: Agent, signal: AbortSignal): Promise<ForgeLocal> {
    return this.track(async control => {
      const run = this.runner(agent, control)
      const git = async (...args: string[]) => (await run([this.config.gitCommand, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args])).stdout
      const root = (await git('rev-parse', '--show-toplevel')).trim()
      const branch = (await git('symbolic-ref', '--short', 'HEAD')).trim()
      const status = await git('status', '--porcelain=v1', '-z', '--untracked-files=normal')
      const diff = await git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=all', '--')
      return { root, branch, status, diff }
    }, signal)
  }

  private provider(id: string): ForgeProvider {
    const provider = this.entries.get(id)
    if (provider === undefined) throw new ForgeError('FORGE_UNAVAILABLE', 'The code-host provider is unavailable.')
    return provider
  }

  private runner(agent: Agent, signal: AbortSignal): ForgeRunner {
    return async (argv, options = {}): Promise<ForgeCommandResult> => {
      const subprocess = agent.ctx.get('subprocess')
      const sandbox = agent.ctx.get('sandbox')
      const policyOwner = agent.ctx.get('sandboxPolicy')
      const directory = agent.ctx.get('workingDirectory')
      if (subprocess === undefined || sandbox === undefined || policyOwner === undefined || directory === undefined) throw new ForgeError('FORGE_UNAVAILABLE', 'Execution providers are unavailable.')
      using bounded = deadline(signal, this.config.timeoutMs, 'FORGE_TIMEOUT')
      const cwd = await directory.ensure(agent, bounded.signal)
      const policy = policyOwner.resolve({ session: agent.session })
      const executable = await subprocess.resolveExecutable(argv[0], undefined, bounded.signal)
      const command = [executable, ...argv.slice(1)]
      const confined = policy.mode === 'danger-full-access' ? command : (await sandbox.confine(command, { ...policy, mode: policy.mode }, bounded.signal)).argv
      bounded.signal.throwIfAborted()
      const child = subprocess.spawn({ argv: confined, cwd, env: {
        GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_PAGER: 'cat', GH_PROMPT_DISABLED: '1', GLAB_CHECK_UPDATE: 'false',
        GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_CONFIG_PARAMETERS: undefined, GIT_CONFIG_COUNT: '0', ...options.env,
      }, signal: bounded.signal, graceMs: this.config.graceMs, stdio: { stdin: options.input === undefined ? 'ignore' : 'pipe',
        stdout: { maxBytes: this.config.maxOutputBytes }, stderr: { maxBytes: this.config.maxOutputBytes } } })
      try {
        if (options.input !== undefined) {
          if (child.stdin === undefined) throw new Error('Forge stdin pipe is unavailable.')
          child.stdin.end(options.input)
        }
        const outcome = await child.done
        bounded.signal.throwIfAborted()
        const streams = child.collected
        if (streams?.stdout === undefined || streams.stderr === undefined) throw new Error('Forge output collectors are unavailable.')
        const stdout = streams.stdout.readFrom(0)
        const stderr = streams.stderr.readFrom(0)
        if (stdout.lossy || stderr.lossy) throw new ForgeError('FORGE_OUTPUT_LIMIT', 'Code-host output exceeds maxOutputBytes.')
        if (outcome.exitCode !== 0) throw new ForgeError('FORGE_COMMAND_FAILED', `Code-host command failed (${outcome.signal ?? outcome.exitCode}). ${stderr.text.trim()}`)
        return { stdout: stdout.text, stderr: stderr.text, exitCode: outcome.exitCode }
      } finally { child.terminate(); await child.waitForExit() }
    }
  }

  private track<T>(operation: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
    const control = AbortSignal.any([signal, this.lifetime.signal])
    control.throwIfAborted()
    const pending = operation(control).finally(() => { this.pending.delete(pending) })
    this.pending.add(pending)
    return pending
  }
}
export default ForgeRegistry
