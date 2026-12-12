/** Real Loader composition; only the operating-system PTY is externally controlled. */
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Group from '@deepseek-ai/cordis-plugin-group'
import Include, { entryListSchema, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { load } from 'js-yaml'
import * as ShellBackend from '@deepseek-ai/dsh-terminal-bash'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm, { ToolCallId } from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import Worlds from '@deepseek-ai/dsh-execution-world'
import Terminals from '@deepseek-ai/dsh-terminal'
import * as ToolTerminal from '@deepseek-ai/dsh-tool-terminal'
import Controller from '@deepseek-ai/dsh-api-terminal-controller'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec, SubprocessTerminalHandle,
  SubprocessTerminalSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { expect, onTestFinished } from 'vitest'
import * as Panel from '../src/index.ts'

/** Controllable process transport, not a substitute for controller or registry behavior. */
export class ControlledPty implements SubprocessTerminalHandle {
  readonly output = new PassThrough()
  readonly outcome = Promise.withResolvers<SubprocessOutcome>()
  readonly done = this.outcome.promise
  readonly writes: string[] = []
  readonly signals: string[] = []
  pid = 0
  inputWaiting = false
  foregroundPgid: number | undefined
  ended = false
  onWrite: ((data: string) => void | Promise<void>) | undefined

  async write(data: string): Promise<void> { this.writes.push(data); await this.onWrite?.(data) }
  async resize(): Promise<void> {}
  async inspectForeground() { return { processGroupId: this.foregroundPgid ?? this.pid, inputWaiting: this.inputWaiting } }
  async inspectActivity() { return { state: this.inputWaiting ? 'idle' as const : 'busy' as const, revision: 0 } }
  async signalForeground(signal: string): Promise<number> { this.signals.push(signal); return this.pid }
  async terminate(): Promise<void> {
    if (this.ended) return
    this.ended = true
    this.output.end()
    this.outcome.resolve({ exitCode: 0, signal: null })
  }
  ready(text = 'PANEL_TRANSPORT_READY\r\n'): void {
    this.pid = 411
    this.inputWaiting = true
    this.output.write(text)
  }
}

class ControlledProcesses extends SubprocessRuntime {
  readonly allocations: { spec: SubprocessTerminalSpawnSpec; handle: ControlledPty }[] = []
  readonly allocated = Promise.withResolvers<ControlledPty>()
  autoReady = true
  async resolveExecutable(command: string): Promise<string> { return command }
  async terminalEnvironment() { return { platform: 'posix' as const, defaultShell: '/controlled/shell' } }
  spawn(_spec: SubprocessSpawnSpec): SubprocessHandle { throw new Error('No ordinary process is allowed in this fixture') }
  async spawnTerminal(spec: SubprocessTerminalSpawnSpec): Promise<SubprocessTerminalHandle> {
    spec.signal?.throwIfAborted()
    const handle = new ControlledPty()
    this.allocations.push({ spec, handle })
    this.allocated.resolve(handle)
    if (this.autoReady) handle.ready()
    return handle
  }
}

/** Load the production tree through an on-disk Cordis include and return public entry operations. */
export async function panelFixture(options: { bundle?: boolean; controller?: boolean } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-panel-business-')))
  await mkdir(join(root, 'nested'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const modules = { shellBackend: ShellBackend, agents: Agents, loop: Loop, sessions: Sessions, projections: Projections, prompt: Prompt, llm: Llm, tools: Tools,
    fs: Fs, policy: Policy, directory: Directory, worlds: Worlds, processes: ControlledProcesses, terminals: Terminals,
    terminalTools: ToolTerminal, controller: Controller, typert: Typert, panel: Panel }
  Object.assign(ctx.loader.builtins, { group: Group, include: Include, ...modules })
  const rows = Object.keys(modules).filter(name => name !== 'shellBackend'
    && !(options.bundle === true && ['panel', 'terminals', 'terminalTools'].includes(name))
    && !(options.controller === false && name === 'controller')).map(name => ({ id: name, name: 'cordis:' + name,
    ...(name === 'loop' ? { config: { agents: [] } }
      : name === 'policy' ? { config: { mode: 'danger-full-access', workspaceRoot: root } }
        : name === 'controller' ? { config: { shellCandidates: [], unattendedTimeoutMs: 0, scrollback: 8 } }
          : name === 'panel' ? { config: { backendType: 'panel', startupSilenceMs: 5, startupTimeoutMs: 1000,
            promptSilenceMs: 5, probeIntervalMs: 10, idleSilenceMs: 50, timeoutMs: 500, maxReadBytes: 256 } }
            : name === 'terminalTools' ? { config: { enableRunInBackground: false, maxResultBytes: 256 } } : {}) }))
  const path = join(root, 'cordis.yml')
  await writeFile(path, rows.map(row => '- ' + JSON.stringify(row)).join('\n') + '\n')
  const patches = options.bundle === true
    ? load(await readFile(new URL('../../terminal-bundle/cordis.patch.yml', import.meta.url), 'utf8'), { schema: entryListSchema }) as PatchOptions[]
    : undefined
  if (options.bundle === true) {
    const previous = ctx.loader.internal
    if (previous === undefined) throw new Error('The Loader must expose its source-plane importer')
    const imported: Record<string, object> = {
      '@deepseek-ai/dsh-terminal': Terminals, '@deepseek-ai/dsh-terminal-bash': ShellBackend,
      '@deepseek-ai/dsh-tool-terminal': ToolTerminal, '@deepseek-ai/dsh-experimental-terminal-panel': Panel,
    }
    ctx.loader.internal = { ...previous, import: async (name, ...args) => imported[name] ?? previous.import(name, ...args) }
  }
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href,
    ...patches === undefined ? {} : { patches } } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined).map(entry => entry.options.name)).toEqual([])
  const agent = await ctx.agentLoop.create(SessionId('panel-business-owner'), {}, { cwd: root })
  const processes = ctx.subprocess as ControlledProcesses
  let sequence = 0
  const call = (name: string, args: unknown = {}, signal = new AbortController().signal) => ctx.tools.execute({
    name, arguments: args, agent, signal, callId: ToolCallId('panel-' + ++sequence),
  })
  const panelEntry = [...ctx.loader.entries()].find(entry => entry.options.id === (options.bundle === true ? 'optional-terminal-panel' : 'panel'))
  if (options.bundle !== true && panelEntry?.fiber === undefined) throw new Error('The panel plugin must load before business assertions')
  const registryEntry = [...ctx.loader.entries()].find(entry => entry.options.id === (options.bundle === true ? 'optional-terminal-registry' : 'terminals'))
  if (registryEntry?.fiber === undefined) throw new Error('The terminal registry must load before business assertions')
  return { ctx, root, agent, processes, call, panelFiber: panelEntry?.fiber, registryFiber: registryEntry.fiber }
}
