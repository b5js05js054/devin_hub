/** Explicit execution-world selection shared by filesystem and command tools. */
import { Context, FiberState, Service } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-shell'
import type {} from '@deepseek-ai/dsh-subprocess'
import type { ExecutionWorld, ExecutionWorldCapture, ExecutionWorldTerminal } from './types.ts'

export type { ExecutionWorld, ExecutionWorldCapture, ExecutionWorldTerminal } from './types.ts'

/** Structured failures before a selected capability can execute. */
export class ExecutionWorldError extends HarnessError {
  constructor(code: 'WORLD_EXECUTION_EXPIRED' | 'WORLD_CAPABILITY_UNAVAILABLE' | 'WORLD_PROVIDER_UNAVAILABLE', message: string) {
    super(message, code)
    this.name = 'ExecutionWorldError'
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context { executionWorlds: ExecutionWorldService }
}

interface WorldScope {
  readonly load: () => Promise<ExecutionWorld>
  resolved?: Promise<ExecutionWorld>
}

/** Owns execution-local world selection without replacing ambient services. */
export class ExecutionWorldService extends Service {
  static inject = ['tools', 'fs', 'workingDirectory']
  private readonly scopes = new Map<ToolExecutionToken, WorldScope>()
  private readonly providers = new Map<'selection', ExecutionWorldCapture>()

  constructor(ctx: Context) {
    super(ctx, 'executionWorlds')
    ctx.on('tools/execute', async (exec, next) => {
      const scope = exec.parent === undefined
        ? { load: this.capture(exec) }
        : this.scopes.get(exec.parent)
      if (scope === undefined) throw this.expired()
      this.scopes.set(exec.token, scope)
      try { return await next() } finally { this.scopes.delete(exec.token) }
    }, { prepend: true })
    ctx.effect(() => () => { this.scopes.clear(); this.providers.clear() }, 'execution-world.lifetime')
  }

  /**
   * Register the sole selection provider as an effect of the calling plugin.
   * @param capture - synchronous selection capture; undefined means no explicit selection.
   * @returns idempotent disposer.
   */
  register(capture: ExecutionWorldCapture): () => void {
    const dispose = this.ctx.effect(() => {
      if (this.providers.has('selection')) throw new TypeError('An execution-world selection provider is already registered.')
      this.providers.set('selection', capture)
      return () => { if (this.providers.get('selection') === capture) this.providers.delete('selection') }
    }, 'execution-world.provider')
    return () => { void dispose() }
  }

  /**
   * Resolve the tree's captured world once; unknown or settled tokens reject.
   * @param exec - execution minted by the existing guarded tool runtime.
   * @returns the same captured capabilities for root and nested calls.
   */
  async resolve(exec: ToolExecution): Promise<ExecutionWorld> {
    const scope = this.scopes.get(exec.token)
    if (scope === undefined) throw this.expired()
    exec.signal.throwIfAborted()
    const world = await (scope.resolved ??= scope.load().then(world => Object.freeze({ ...world,
      ...world.sandboxPolicy === undefined ? {} : { sandboxPolicy: Object.freeze({ ...world.sandboxPolicy }) },
    })))
    exec.signal.throwIfAborted()
    if (this.scopes.get(exec.token) !== scope) throw this.expired()
    return world
  }

  private capture(exec: ToolExecution): () => Promise<ExecutionWorld> {
    const provider = this.providers.get('selection')
    const selected = provider?.(exec)
    if (selected !== undefined) {
      return async () => {
        if (this.providers.get('selection') !== provider) {
          throw new ExecutionWorldError('WORLD_PROVIDER_UNAVAILABLE', 'The selected execution provider was removed. Select an available host before retrying.')
        }
        const world = await selected()
        if (this.providers.get('selection') !== provider) {
          throw new ExecutionWorldError('WORLD_PROVIDER_UNAVAILABLE', 'The selected execution provider was removed while opening. Select an available host before retrying.')
        }
        return world
      }
    }
    const fs = this.ctx.fs
    const shell = this.ctx.get('shell')
    const policyProvider = this.ctx.get('sandboxPolicy')
    const policyRequest = exec.agent === undefined ? {} : { session: exec.agent.session }
    const resolvePolicy = policyProvider?.resolve.bind(policyProvider)
    const policy = resolvePolicy?.(policyRequest)
    const subprocess = this.ctx.get('subprocess')
    const sandbox = this.ctx.get('sandbox')
    let terminal: ExecutionWorldTerminal | undefined
    if (subprocess !== undefined && resolvePolicy !== undefined && policyProvider !== undefined) {
      const environment = subprocess.terminalEnvironment.bind(subprocess)
      const executable = subprocess.resolveExecutable.bind(subprocess)
      const spawn = subprocess.spawnTerminal.bind(subprocess)
      const confine = sandbox?.confine.bind(sandbox)
      const assertSubprocess = this.captureProviderCheck('subprocess')
      const assertPolicy = this.captureProviderCheck('sandboxPolicy')
      const assertSandbox = confine === undefined ? undefined : this.captureProviderCheck('sandbox')
      terminal = Object.freeze<ExecutionWorldTerminal>({
        terminalEnvironment: (...args) => { assertSubprocess(); return environment(...args) },
        resolveExecutable: (...args) => { assertSubprocess(); return executable(...args) },
        spawnTerminal: (...args) => { assertSubprocess(); return spawn(...args) },
        ...confine === undefined || assertSandbox === undefined ? {} : {
          confine: (...args: Parameters<typeof confine>) => { assertSandbox(); return confine(...args) },
        },
        currentPolicy: () => { assertPolicy(); return { ...resolvePolicy(policyRequest) } },
      })
    }
    const sandboxPolicy = policy === undefined ? undefined : Object.freeze({ ...policy })
    const directory = exec.agent === undefined ? undefined : this.ctx.workingDirectory.capture(exec.agent, exec.signal)
    return async () => ({ fs,
      ...shell === undefined ? {} : { shell },
      ...terminal === undefined ? {} : { terminal },
      ...sandboxPolicy === undefined ? {} : { sandboxPolicy },
      ...directory === undefined ? {} : { cwd: await directory() },
    })
  }

  private captureProviderCheck(name: 'subprocess' | 'sandbox' | 'sandboxPolicy'): () => void {
    const key = this.ctx[Context.isolate][name]
    const fiber = key === undefined ? undefined : this.ctx.reflect.store[key]?.fiber
    return () => {
      if (fiber === undefined || fiber.uid === null || fiber.state !== FiberState.ACTIVE) {
        throw new ExecutionWorldError('WORLD_PROVIDER_UNAVAILABLE', `The captured ${name} provider is unavailable. Open a new terminal after the provider is available.`)
      }
      fiber.assertActive()
    }
  }

  private expired(): ExecutionWorldError {
    return new ExecutionWorldError('WORLD_EXECUTION_EXPIRED', 'Execution world is not available outside an active tool execution.')
  }
}

export default ExecutionWorldService
