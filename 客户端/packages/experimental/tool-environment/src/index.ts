/** Durable per-Session host selection; execution providers remain explicitly registered. */
import { posix, win32 } from 'node:path'
import { Context, Service, symbols } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { appendPluginRecord, pluginRecordOf, type Session } from '@deepseek-ai/dsh-session'
import { EnvironmentError, type EnvironmentId } from '@deepseek-ai/dsh-experimental-environment'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { defineTool, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { ExecutionWorldError, type ExecutionWorld } from '@deepseek-ai/dsh-execution-world'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { ToolEnvironmentSelection, ToolEnvironmentState } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Whole committed execution host and directory; old readers may ignore this optional plugin state. */
    'plugin:tool-environment/selection': ToolEnvironmentSelection
  }
}

/** Model host changes remain disabled unless explicitly configured. */
export interface Config { allowHostSwitch: boolean }

declare module '@deepseek-ai/cordis' { interface Context { toolEnvironments: ToolEnvironmentService } }

const hostSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u).transform(value => value as EnvironmentId)
const selectionSchema = z.object({
  host: hostSchema, cwd: z.string().refine(value => posix.isAbsolute(value) || win32.isAbsolute(value)),
}).strict()
const stateSchema = z.object({ selection: selectionSchema.nullable(), invalid: z.boolean() }).strict()

function originalFs(fs: FileSystem): FileSystem {
  for (;;) {
    const original = (fs as FileSystem & { [symbols.original]?: FileSystem })[symbols.original]
    if (original === undefined) return fs
    fs = original
  }
}

/** Owns logged selection without replacing tools or bypassing their executors. */
export class ToolEnvironmentService extends Service {
  static inject = ['environments', 'tools', 'workingDirectory', 'sessionProjections', 'systemPrompt',
    'executionWorlds', 'fs', 'sandboxPolicy']
  static Config: schema<Config> = schema.object({ allowHostSwitch: schema.boolean().default(false) })

  private readonly pending = new WeakMap<Session, Promise<void>>()
  private readonly operations = new Set<Promise<unknown>>()
  private readonly lifetime = new AbortController()

  /**
   * @param ctx - registrant with the host registry, tools and durable Session projections.
   * @param config - whether model-originated host changes may commit.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'toolEnvironments')
    ctx.sessionProjections.register({
      key: 'toolEnvironment', stateVersion: 1, stateSchema,
      init: (): ToolEnvironmentState => ({ selection: null, invalid: false }),
      apply: (state, event) => {
        const record = pluginRecordOf(event)
        if (record?.type !== 'plugin:tool-environment/selection') return state
        const parsed = selectionSchema.safeParse(record.data)
        return parsed.success ? { selection: parsed.data, invalid: false } : { selection: null, invalid: true }
      },
      wire: { viewSchema: stateSchema, view: state => state },
    })
    ctx.systemPrompt.context({
      name: 'tool-environment:selection', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true, interpolate: false,
      text: ({ agent }) => {
        if (agent === undefined) return ''
        const state = this.stateOf(agent.session)
        if (state.invalid) return 'The recorded execution host is invalid. Host-dependent tools are unavailable.'
        if (state.selection === null) return ''
        return `Selected execution host: ${JSON.stringify(state.selection.host)}. Current host directory: ${JSON.stringify(state.selection.cwd)}.`
      },
    })
    ctx.tools.register(defineTool({
      name: 'change_host',
      description: 'Select a registered execution host and its working directory. Does not log in or change sandbox permissions.',
      parameters: { host: { type: 'string', required: true }, cwd: { type: 'string' } },
      output: { schema: { type: 'object', additionalProperties: false, properties: {
        host: { type: 'string', required: true }, cwd: { type: 'string', required: true },
      } }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      execute: (args: { host: string; cwd?: string }, exec) => {
        if (!config.allowHostSwitch) throw new HarnessError('Model host switching is disabled. Ask the user to select the host.', 'HOST_SWITCH_DISABLED')
        if (exec.agent === undefined) throw new HarnessError('Host selection requires a conversation.', 'HOST_SELECTION_OWNER_REQUIRED')
        return this.set(exec.agent, args, exec.signal)
      },
    }))
    ctx.executionWorlds.register(exec => this.capture(exec))
    ctx.effect(() => async () => {
      this.lifetime.abort(new Error('Environment selection disposed'))
      await Promise.allSettled(this.operations)
    }, 'tool-environment.operations')
  }

  private capture(exec: ToolExecution): (() => Promise<ExecutionWorld>) | undefined {
    if (exec.agent === undefined) return undefined
    const state = this.stateOf(exec.agent.session)
    if (state.invalid) return () => Promise.reject(
      new HarnessError('Recorded execution host is invalid. Select a registered host again.', 'HOST_SELECTION_INVALID'),
    )
    if (state.selection === null) return undefined
    const selected = { ...state.selection }
    const signal = AbortSignal.any([exec.signal, this.lifetime.signal])
    const open = this.ctx.environments.capture(selected.host, signal)
    const policy = { ...this.ctx.sandboxPolicy.resolve({ session: exec.agent.session }) }
    const hostFs = originalFs(this.ctx.fs)
    return async () => {
      const world = await open()
      const sameHost = originalFs(world.fs) === hostFs
      const workspaceRoot = sameHost ? policy.workspaceRoot : world.fs.processPathFromHostPath(policy.workspaceRoot)
      if (workspaceRoot === undefined) {
        throw new ExecutionWorldError('WORLD_CAPABILITY_UNAVAILABLE', 'The selected host cannot map the original workspace into its filesystem.')
      }
      if (!sameHost && policy.mode !== 'danger-full-access'
        && (world.fs.sandboxMode === undefined || (world.shell !== undefined && world.shell.sandboxMode === undefined))) {
        throw new ExecutionWorldError('WORLD_CAPABILITY_UNAVAILABLE', 'The selected host cannot enforce the current file policy. Use a paired confined provider.')
      }
      const cwd = await world.directory(selected.cwd, selected.cwd, signal)
      signal.throwIfAborted()
      return { fs: world.fs, cwd, sandboxPolicy: { ...policy, workspaceRoot },
        ...world.shell === undefined ? {} : { shell: world.shell } }
    }
  }

  private stateOf(session: Session): ToolEnvironmentState {
    const state = this.ctx.sessionProjections.stateOf(session, 'toolEnvironment')
    if (state === undefined) throw new HarnessError('Execution host selection is unavailable. Reload the host selection plugin before retrying.', 'HOST_SELECTION_UNAVAILABLE')
    return state
  }

  /**
   * @param session - owning Session, including resumed or forked logs.
   * @returns the latest valid selection, or the existing local Session directory when unset.
   * @throws when a durable selection is malformed; invalid data never selects local implicitly.
   */
  selectionOf(session: Session): ToolEnvironmentSelection {
    const state = this.stateOf(session)
    if (state.invalid) throw new HarnessError('Recorded execution host is invalid. Select a registered host again.', 'HOST_SELECTION_INVALID')
    return state.selection ?? { host: this.ctx.environments.id('local'), cwd: this.ctx.workingDirectory.get(session) }
  }

  /**
   * Validate and commit a trusted host selection without changing the original Session workspace.
   * @param agent - exact Session owner.
   * @param selection - registered host and optional relative or absolute directory.
   * @param signal - cancellation before commit.
   * @returns the canonical committed selection; invalid directories leave the prior selection unchanged.
   */
  set(agent: Agent, selection: { host: string; cwd?: string }, signal: AbortSignal): Promise<ToolEnvironmentSelection> {
    const control = AbortSignal.any([signal, this.lifetime.signal])
    const session = agent.session
    const operation = (this.pending.get(session) ?? Promise.resolve()).then(async () => {
      control.throwIfAborted()
      agent.ctx.fiber.assertActive()
      const host = this.ctx.environments.id(selection.host)
      const world = await this.ctx.environments.open(host, control)
      const state = this.stateOf(session)
      const previous = state.selection
      const base = previous?.host === host ? previous.cwd
        : world.cwd ?? (host === 'local' ? this.ctx.workingDirectory.get(session) : undefined)
      if (base === undefined) throw new EnvironmentError('ENVIRONMENT_DIRECTORY_INVALID', 'The selected host has no default directory.')
      const cwd = await world.directory(selection.cwd ?? base, base, control)
      control.throwIfAborted()
      agent.ctx.fiber.assertActive()
      const committed = { host, cwd }
      if (previous?.host !== host || previous.cwd !== cwd || state.invalid) {
        appendPluginRecord(session, 'plugin:tool-environment/selection', committed)
      }
      return committed
    })
    const settled = operation.finally(() => this.operations.delete(settled))
    this.operations.add(settled)
    this.pending.set(session, settled.then(() => {}, () => {}))
    return settled
  }
}

export default ToolEnvironmentService
