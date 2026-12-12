/** Real Loader consumers retain one captured execution world across native and PTC calls. */
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm, { ToolCallId } from '@deepseek-ai/dsh-llm'
import Tools, { defineTool, type ToolExecution } from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import ConfinedFs from '@deepseek-ai/dsh-fs-sandbox'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import * as ToolBash from '@deepseek-ai/dsh-tool-bash'
import * as ToolPwsh from '@deepseek-ai/dsh-tool-pwsh'
import * as ShellEnv from '@deepseek-ai/dsh-shell-env'
import { ShellExecutor, type ShellExecRequest, type ShellExecSpec, type ShellExecution } from '@deepseek-ai/dsh-shell'
import NodeRuntime from '@deepseek-ai/dsh-ptc-runtime-node'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import * as PtcRegistry from '@deepseek-ai/dsh-tool-registry-ptc'
import { expect, it, onTestFinished, vi } from 'vitest'
import Worlds, { type ExecutionWorld } from '../src/index.ts'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { SandboxProvider } from '@deepseek-ai/dsh-sandbox'

class ObservedFs extends Fs {
  resolutions = 0
  override resolve(path: string, options?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget> {
    this.resolutions++
    return super.resolve(path, options)
  }
}

/** Deterministic external command provider: the launched command is replaced, not the consumer. */
class TracerShell extends ShellExecutor {
  resolve(request: ShellExecRequest): ShellExecSpec {
    return { ...request, workdir: request.workdir ?? '/executor-default', timeoutMs: request.timeoutMs ?? 5000,
      stdoutMaxBytes: 4096, onExpiry: request.onExpiry ?? 'kill', sandboxPolicy: request.sandboxPolicy }
  }
  async execute(spec: ShellExecSpec): Promise<ShellExecution> {
    const text = JSON.stringify({ workdir: spec.workdir, policy: spec.sandboxPolicy ?? null, command: spec.command })
    const silent = { readFrom: (fromByte: number) => ({ text: '', nextOffset: fromByte, lossy: false }) }
    return { status: 'completed', exitCode: 0, signal: null, done: Promise.resolve(), kill: () => false,
      readOutput: () => ({ delta: text, lossy: false }), observed: { stdout: silent, stderr: silent },
      result: async () => ({ exitCode: 0, signal: null, timedOut: false, aborted: false, timeoutMs: spec.timeoutMs,
        stdout: { text, truncated: false }, stderr: { text: '', truncated: false } }) }
  }
}

async function load(ctx: Context, root: string, modules: Record<string, unknown>, rows: object[]) {
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, ...modules })
  const config = join(root, 'cordis.yml')
  await writeFile(config, rows.map(row => '- ' + JSON.stringify(row)).join('\n') + '\n')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined).map(entry => entry.options.name)).toEqual([])
}

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-execution-world-')))
  const ctx = new Context()
  const remote = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await remote.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const hostRoot = join(root, 'host')
  const selectedRoot = join(root, 'selected')
  await mkdir(hostRoot)
  await mkdir(selectedRoot)
  await writeFile(join(hostRoot, 'same.txt'), 'host-only')
  await writeFile(join(selectedRoot, 'same.txt'), 'selected-only')
  await load(remote, selectedRoot, { sessions: Sessions, projections: Projections, prompt: Prompt, policy: Policy, fs: ConfinedFs, shell: TracerShell }, [
    { name: 'cordis:sessions' }, { name: 'cordis:projections' }, { name: 'cordis:prompt' },
    { name: 'cordis:policy', config: { mode: 'read-only', workspaceRoot: selectedRoot } },
    { name: 'cordis:fs', config: { cwd: selectedRoot } }, { name: 'cordis:shell' },
  ])
  const modules = { sessions: Sessions, projections: Projections, prompt: Prompt, llm: Llm, agents: Agents, tools: Tools, loop: Loop,
    fs: ObservedFs, policy: Policy, directory: Directory, worlds: Worlds, files: ToolFs, shell: TracerShell, env: ShellEnv,
    bash: ToolBash, pwsh: ToolPwsh, processes: Processes, sandbox: Sandbox, runtime: NodeRuntime, ptc: PtcRegistry }
  await load(ctx, hostRoot, modules, [
    ...['sessions', 'projections', 'prompt', 'llm', 'agents', 'tools'].map(name => ({ name: 'cordis:' + name })),
    { name: 'cordis:loop', config: { agents: [] } }, { name: 'cordis:fs', config: { cwd: hostRoot } },
    { name: 'cordis:policy', config: { mode: 'danger-full-access', workspaceRoot: hostRoot } },
    { name: 'cordis:directory', config: { defaultDirectory: hostRoot } }, { name: 'cordis:worlds' },
    { name: 'cordis:shell' }, { name: 'cordis:env' }, { name: 'cordis:files', config: { readImage: false } },
    { name: 'cordis:bash', config: { enableRunInBackground: false } }, { name: 'cordis:pwsh', config: { enableRunInBackground: false } },
    { name: 'cordis:processes' }, { name: 'cordis:sandbox' }, { name: 'cordis:runtime', config: { executionMode: 'per-call', launch: { kind: 'node-script', executable: process.execPath } } },
  ])
  const agent = await ctx.agentLoop.create(SessionId('world-owner'), {}, { cwd: hostRoot })
  const selected: ExecutionWorld = { fs: remote.fs, cwd: selectedRoot, shell: remote.shell,
    sandboxPolicy: { mode: 'read-only', workspaceRoot: selectedRoot, sessionId: agent.id } }
  let selection: ExecutionWorld | undefined
  let opened = 0
  const provider = ctx.plugin({ name: 'world-test-selection', inject: ['executionWorlds', 'tools'], apply(scope: Context) {
    scope.executionWorlds.register(() => {
      const captured = selection
      return captured === undefined ? undefined : async () => { opened++; return captured }
    })
  } })
  await provider
  let serial = 0
  const call = (name: string, args: unknown = {}) => ctx.tools.execute({ name, arguments: args, agent,
    callId: ToolCallId('world-' + ++serial), signal: new AbortController().signal })
  return { ctx, remote, root, hostRoot, selectedRoot, agent, selected, provider, call,
    choose: (world: ExecutionWorld | undefined) => { selection = world }, opens: () => opened }
}

it('runs an unrelated tool without resolving files or opening a selected host', async () => {
  const f = await fixture()
  f.choose(f.selected)
  f.ctx.tools.register(defineTool({ name: 'noop', description: 'Return a literal', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: async () => 'untouched' }))
  const before = (f.ctx.fs as ObservedFs).resolutions
  expect(await f.call('noop')).toMatchObject({ isError: false, value: 'untouched' })
  expect((f.ctx.fs as ObservedFs).resolutions).toBe(before)
  expect(f.opens()).toBe(0)
}, 30000)

it('reads through the selected filesystem instead of the host copy', async () => {
  const f = await fixture()
  f.choose(f.selected)
  expect(await f.call('read', { file_path: 'same.txt' })).toMatchObject({ isError: false,
    value: { path: join(f.selectedRoot, 'same.txt'), lines: [{ number: 1, text: 'selected-only' }] } })
}, 30000)

it('rejects a direct selected-world readonly mutation before either copy changes', async () => {
  const f = await fixture()
  f.choose(f.selected)
  const denied = await f.call('write', { file_path: 'same.txt', content: 'must-not-publish' })
  expect(denied).toMatchObject({ isError: true, error: { info: { code: 'FS_SANDBOX_DENIED' } } })
  expect(await readFile(join(f.selectedRoot, 'same.txt'), 'utf8')).toBe('selected-only')
  expect(await readFile(join(f.hostRoot, 'same.txt'), 'utf8')).toBe('host-only')
}, 30000)

it.each(['write', 'bash', 'pwsh'])('refuses unadvertised escalation in the %s executor after selecting a confined world', async tool => {
  const f = await fixture()
  f.choose(f.selected)
  const args = tool === 'write' ? { file_path: 'same.txt', content: 'must-not-publish' }
    : { command: 'must-not-launch', description: 'Require advertised escalation authority' }
  const result = await f.call(tool, { ...args, sandbox_permissions: 'danger-full-access', justification: 'Request unadvertised permission.' })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'SANDBOX_ESCALATION_UNAVAILABLE' } } })
  expect(await readFile(join(f.selectedRoot, 'same.txt'), 'utf8')).toBe('selected-only')
  expect(await readFile(join(f.hostRoot, 'same.txt'), 'utf8')).toBe('host-only')
}, 30000)

it('inherits root selection across a real Host run_code even when selection changes before the first inner read', async () => {
  const f = await fixture()
  f.choose(f.selected)
  f.ctx.tools.register(defineTool({ name: 'switch_selection', description: 'Change the selection for later roots', parameters: {},
    output: { schema: { type: 'null' }, render: () => [] }, execute: async () => { f.choose(undefined); return null } }))
  await f.ctx.loader.create({ name: 'cordis:ptc' })
  await f.ctx.loader.await()
  const result = await f.call('run_code', { description: 'Read captured selected-world file',
    code: ['await tools.switch_selection({}); return await tools.read({ file_path: ', JSON.stringify('same.txt'), ' })'].join('') })
  expect(result.isError, JSON.stringify(result)).toBe(false)
  expect(result.value).toMatchObject({ logs: [], result: { path: join(f.selectedRoot, 'same.txt'), lines: [{ number: 1, text: 'selected-only' }] } })
  expect(f.opens()).toBe(1)
  expect(await readFile(join(f.hostRoot, 'same.txt'), 'utf8')).toBe('host-only')
}, 30000)

it.each(['bash', 'pwsh'])('refuses selected fs-only worlds in the %s executor instead of using the host shell', async tool => {
  const f = await fixture()
  f.choose({ fs: f.selected.fs, cwd: f.selectedRoot, sandboxPolicy: f.selected.sandboxPolicy! })
  expect(await f.call(tool, { command: 'must-not-launch', description: 'Require selected world command capability' }))
    .toMatchObject({ isError: true, error: { info: { code: 'WORLD_CAPABILITY_UNAVAILABLE' } } })
}, 30000)

it('restores an unavailable captured local directory without replacing a newer committed directory', async () => {
  const f = await fixture()
  const temporary = join(f.hostRoot, 'temporary')
  const later = join(f.hostRoot, 'later')
  await mkdir(temporary)
  await mkdir(later)
  await f.ctx.workingDirectory.set(f.agent, temporary)
  let hold: ToolExecution | undefined
  f.ctx.tools.register(defineTool({ name: 'capture_then_move', description: 'Resolve a captured directory after a new directory commits', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async (_args, exec) => {
      hold = exec
      await f.ctx.workingDirectory.set(f.agent, later)
      await rm(temporary, { recursive: true })
      return (await f.ctx.executionWorlds.resolve(exec)).cwd!
    } }))
  expect(await f.call('capture_then_move')).toMatchObject({ isError: false, value: f.hostRoot })
  expect(f.ctx.workingDirectory.get(f.agent.session)).toBe(later)
  await expect(f.ctx.executionWorlds.resolve(hold!)).rejects.toMatchObject({ code: 'WORLD_EXECUTION_EXPIRED' })
}, 30000)

it('recovers a disappeared captured directory when the Session still selects it', async () => {
  const f = await fixture()
  const temporary = join(f.hostRoot, 'gone')
  await mkdir(temporary)
  await f.ctx.workingDirectory.set(f.agent, temporary)
  await rm(temporary, { recursive: true })
  expect(await f.call('read', { file_path: 'same.txt' })).toMatchObject({ isError: false,
    value: { path: join(f.hostRoot, 'same.txt'), lines: [{ text: 'host-only' }] } })
  expect(f.ctx.workingDirectory.get(f.agent.session)).toBe(f.hostRoot)
}, 30000)

it('keeps an existing captured directory after a newer directory commits', async () => {
  const f = await fixture()
  const later = join(f.hostRoot, 'newer')
  await mkdir(later)
  f.ctx.tools.register(defineTool({ name: 'capture_then_change', description: 'Resolve a captured directory after changing the Session', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async (_args, exec) => {
      await f.ctx.workingDirectory.set(f.agent, later)
      return (await f.ctx.executionWorlds.resolve(exec)).cwd!
    } }))
  expect(await f.call('capture_then_change')).toMatchObject({ isError: false, value: f.hostRoot })
  expect(f.ctx.workingDirectory.get(f.agent.session)).toBe(later)
}, 30000)

it.each(['bash', 'pwsh'])('passes the selected world directory to the %s provider', async tool => {
  const f = await fixture()
  f.choose(f.selected)
  await mkdir(join(f.selectedRoot, 'nested'))
  const result = await f.call(tool, { command: 'show-world', description: 'Inspect selected command directory', workdir: 'nested' })
  expect(result.isError, JSON.stringify(result)).toBe(false)
  expect(result.value).toMatchObject({ cwd: join(f.selectedRoot, 'nested'), stdout: {
    text: JSON.stringify({ workdir: join(f.selectedRoot, 'nested'), policy: null, command: 'show-world' }) } })
}, 30000)

it('keeps the original guard denial before any selected provider opens', async () => {
  const f = await fixture()
  f.choose(f.selected)
  f.ctx.tools.guard(exec => exec.name === 'read' ? 'selected read denied' : undefined)
  expect(await f.call('read', { file_path: 'same.txt' })).toMatchObject({ isError: true })
  expect(f.opens()).toBe(0)
}, 30000)

it('captures bound paired terminal methods before a root body replaces ambient methods', async () => {
  const f = await fixture()
  vi.spyOn(f.ctx.subprocess, 'terminalEnvironment').mockResolvedValue({ platform: 'posix', defaultShell: '/captured/shell' })
  f.ctx.tools.register(defineTool({
    name: 'captured_terminal_probe', description: 'Observe a captured terminal provider.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      f.ctx.subprocess.terminalEnvironment = async () => ({ platform: 'posix', defaultShell: '/late/shell' })
      const world: ExecutionWorld & { terminal?: Pick<SubprocessRuntime, 'terminalEnvironment'> } = await f.ctx.executionWorlds.resolve(exec)
      expect(world.terminal, 'Default worlds must carry a paired terminal capability').toBeDefined()
      return JSON.stringify(await world.terminal!.terminalEnvironment(exec.signal))
    },
  }))
  expect(await f.call('captured_terminal_probe')).toMatchObject({ isError: false,
    value: JSON.stringify({ platform: 'posix', defaultShell: '/captured/shell' }) })
}, 30000)

it('captures confinement with the terminal provider instead of resolving a replacement sandbox', async () => {
  const f = await fixture()
  const captured = vi.spyOn(f.ctx.sandbox, 'confine').mockResolvedValue({ argv: ['/captured/confined'],
    enforcement: 'full', denialSignatures: [], runnerFailureRules: [] })
  f.ctx.tools.register(defineTool({
    name: 'captured_terminal_confine', description: 'Exercise captured terminal confinement.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      f.ctx.sandbox.confine = async () => { throw new Error('A live replacement sandbox must not run') }
      const world: ExecutionWorld & { terminal?: { confine?: SandboxProvider['confine'] } } = await f.ctx.executionWorlds.resolve(exec)
      expect(world.terminal?.confine).toBeDefined()
      const result = await world.terminal!.confine!(['/shell'], { mode: 'read-only', workspaceRoot: f.hostRoot }, exec.signal)
      return JSON.stringify(result.argv)
    },
  }))
  expect(await f.call('captured_terminal_confine')).toMatchObject({ isError: false, value: JSON.stringify(['/captured/confined']) })
  expect(captured).toHaveBeenCalledWith(['/shell'], { mode: 'read-only', workspaceRoot: f.hostRoot }, expect.any(AbortSignal))
}, 30000)

it.each(['subprocess', 'sandbox', 'sandboxPolicy'] as const)('refuses captured %s terminal authority after its provider is replaced', async service => {
  const f = await fixture()
  const entryName = { subprocess: 'cordis:processes', sandbox: 'cordis:sandbox', sandboxPolicy: 'cordis:policy' }[service]
  const entry = [...f.ctx.loader.entries()].find(item => item.options.name === entryName)
  const provider = entry?.fiber
  if (entry === undefined || provider === undefined) throw new Error('The captured provider must be active')
  vi.spyOn(f.ctx.subprocess, 'terminalEnvironment').mockResolvedValue({ platform: 'posix', defaultShell: '/captured/shell' })
  vi.spyOn(f.ctx.subprocess, 'resolveExecutable').mockResolvedValue('/captured/shell')
  vi.spyOn(f.ctx.subprocess, 'spawnTerminal').mockRejectedValue(new Error('A removed provider must not allocate a PTY'))
  vi.spyOn(f.ctx.sandbox, 'confine').mockResolvedValue({ argv: ['/captured/confined'],
    enforcement: 'full', denialSignatures: [], runnerFailureRules: [] })
  f.ctx.tools.register(defineTool({
    name: 'removed_terminal_probe', description: 'Refuse terminal authority from a replaced provider.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      const world = await f.ctx.executionWorlds.resolve(exec)
      const terminal = world.terminal
      if (terminal === undefined) throw new Error('The default world must capture terminal authority')
      const options = { ...entry.options, id: 'terminal-provider-replacement', disabled: false }
      f.ctx.loader.remove(entry.id)
      await provider.dispose()
      await f.ctx.loader.create(options)
      await f.ctx.loader.await()
      expect(f.ctx.get(service)).toBeDefined()
      const operations: (() => unknown)[] = service === 'subprocess'
        ? [() => terminal.terminalEnvironment(exec.signal), () => terminal.resolveExecutable('/shell', undefined, exec.signal),
          () => terminal.spawnTerminal({ argv: ['/shell'], cwd: f.hostRoot, rows: 4, cols: 10, terminalType: 'xterm-256color', graceMs: 100 })]
        : service === 'sandbox'
          ? [() => terminal.confine!(['/shell'], { mode: 'read-only', workspaceRoot: f.hostRoot }, exec.signal)]
          : [() => terminal.currentPolicy()]
      for (const operation of operations) {
        await expect(Promise.resolve().then(operation)).rejects.toMatchObject({ code: 'WORLD_PROVIDER_UNAVAILABLE' })
      }
      return 'refused'
    },
  }))
  const result = await f.call('removed_terminal_probe')
  expect(result, JSON.stringify(result)).toMatchObject({ isError: false, value: 'refused' })
}, 30000)

it('does not supply ambient terminal authority to an explicitly selected world', async () => {
  const f = await fixture()
  f.choose(f.selected)
  f.ctx.tools.register(defineTool({
    name: 'selected_terminal_probe', description: 'Observe terminal authority without allocating.', parameters: {},
    output: { schema: { type: 'boolean' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute(_args, exec) { return 'terminal' in await f.ctx.executionWorlds.resolve(exec) },
  }))
  expect(await f.call('selected_terminal_probe')).toMatchObject({ isError: false, value: false })
}, 30000)

it('removes the selection provider on disposal and keeps default local behavior', async () => {
  const f = await fixture()
  f.choose(f.selected)
  expect(await f.call('read', { file_path: 'same.txt' })).toMatchObject({ value: { lines: [{ text: 'selected-only' }] } })
  await f.provider.dispose()
  expect(await f.call('read', { file_path: 'same.txt' })).toMatchObject({ isError: false, value: { path: join(f.hostRoot, 'same.txt'), lines: [{ text: 'host-only' }] } })
}, 30000)
