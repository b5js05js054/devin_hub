/** Actual Host Loader, Session and terminal control; only operating-system PTYs are controlled. */
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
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
import * as TerminalTools from '@deepseek-ai/dsh-tool-terminal'
import * as Panel from '@deepseek-ai/dsh-experimental-terminal-panel'
import TerminalController from '@deepseek-ai/dsh-api-terminal-controller'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import SettingsController from '@deepseek-ai/dsh-api-settings-controller'
import Typert from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import Uploads from '@deepseek-ai/dsh-client-file-upload'
import * as Remotes from '@deepseek-ai/dsh-api-remotes'
import Commands from '@deepseek-ai/dsh-commands'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Query from '@deepseek-ai/dsh-session-query-sqlite'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import Workspace from '@deepseek-ai/dsh-workspace'
import Settings from '@deepseek-ai/dsh-settings'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import * as HostTheme from '@deepseek-ai/dsh-client-ui-theme'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec, SubprocessTerminalHandle, SubprocessTerminalSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { expect } from 'vitest'

/** External PTY with explicit output, input and process lifetime observations. */
export class ControlledPty implements SubprocessTerminalHandle {
  readonly output = new PassThrough()
  readonly outcome = Promise.withResolvers<SubprocessOutcome>()
  readonly done = this.outcome.promise
  readonly writes: string[] = []
  readonly sizes: { cols: number; rows: number }[] = []
  readonly signals: string[] = []
  readonly pid = 411
  ended = false
  async write(data: string): Promise<void> { this.writes.push(data); this.output.write(data + '\r\n') }
  async resize(cols: number, rows: number): Promise<void> { this.sizes.push({ cols, rows }) }
  async inspectForeground() { return { processGroupId: this.pid, inputWaiting: true } }
  async inspectActivity() { return { state: 'idle' as const, revision: 0 } }
  async signalForeground(signal: string): Promise<number> { this.signals.push(signal); return this.pid }
  async terminate(): Promise<void> {
    if (this.ended) return
    this.ended = true
    this.output.end()
    this.outcome.resolve({ exitCode: 0, signal: null })
  }
}

class ControlledProcesses extends SubprocessRuntime {
  readonly allocations: { spec: SubprocessTerminalSpawnSpec; handle: ControlledPty }[] = []
  async resolveExecutable(command: string): Promise<string> { return command }
  async terminalEnvironment() { return { platform: 'posix' as const, defaultShell: '/controlled/shell' } }
  spawn(_spec: SubprocessSpawnSpec): SubprocessHandle { throw new Error('Unexpected ordinary process allocation') }
  async spawnTerminal(spec: SubprocessTerminalSpawnSpec): Promise<SubprocessTerminalHandle> {
    spec.signal?.throwIfAborted()
    const handle = new ControlledPty()
    this.allocations.push({ spec, handle })
    handle.output.write('VISIBLE_PTY_READY\r\n')
    return handle
  }
}

/** Boot the complete Host path before any Client UI assertion. */
export async function bootTerminalHost() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-terminal-client-')))
  let ctx: Context | undefined
  try {
    const dir = join(root, 'profile')
    await mkdir(dir)
    initProfile(dir, [])
    await writeFile(join(root, 'package.json'), '{"name":"terminal-ui-test-installation"}\n')
    const modules = { agents: Agents, loop: Loop, sessions: Sessions, projections: Projections, prompt: Prompt,
      llm: Llm, tools: Tools, fs: Fs, policy: Policy, directory: Directory, worlds: Worlds, processes: ControlledProcesses,
      terminals: Terminals, terminalTools: TerminalTools, panel: Panel, terminalController: TerminalController,
      sessionController: SessionController, defaultModel: DefaultModel, settingsController: SettingsController,
      typert: Typert, gateway: Gateway, access: RemoteAccess, attachments: Attachments, connection: Connection,
      uploads: Uploads, remotes: Remotes, commands: Commands, credentials: Credentials, jsonl: Jsonl, query: Query,
      storage: Storage, domain: StorageDomain, json: StorageJson, workspace: Workspace, settings: Settings,
      editor: ConfigEditor, theme: HostTheme }
    const configs: Record<string, object> = {
      loop: { agents: [] }, policy: { mode: 'danger-full-access', workspaceRoot: root },
      directory: { defaultDirectory: root }, terminalController: { shellCandidates: [], unattendedTimeoutMs: 0, scrollback: 8 },
      panel: { backendType: 'panel', startupSilenceMs: 5, startupTimeoutMs: 1000, promptSilenceMs: 5,
        probeIntervalMs: 10, idleSilenceMs: 50, timeoutMs: 500, maxReadBytes: 256 },
      terminalTools: { enableRunInBackground: false, maxResultBytes: 256 },
      json: { root: join(root, 'storage') }, domain: { backend: 'json' },
      jsonl: { root: join(root, 'sessions'), compression: 'none' }, query: { path: ':memory:', openAt: 'never' },
      credentials: { dshHome: join(root, 'home'), watch: false }, attachments: { dshHome: join(root, 'home') },
      connection: { authentication: 'external' }, defaultModel: { provider: 'fixture', model: 'unused' }, theme: { preference: 'light' },
    }
    const rows = Object.keys(modules).map(name => ({ id: name === 'theme' ? 'ui-theme' : name, name: 'cordis:' + name,
      ...configs[name] === undefined ? {} : { config: configs[name] } }))
    await writeFile(join(dir, 'cordis.patch.yml'), JSON.stringify([{ insert: rows }]))
    await writeFile(join(dir, 'cordis.yml'), '[]\n')
    const profile: ProfileContext = { name: 'terminal-client', dir, startedBundles: [],
      patchPath: join(dir, 'cordis.patch.yml'), installAnchor: join(root, 'package.json'),
      cwd: root, home: root, overlays: [], telemetryDisabledEnv: undefined }
    ctx = await boot(profile.name, join(dir, 'cordis.yml'), readProfilePatches(profile.name, profile), (scope) => {
      ctx = scope
      scope.provide('profileContext', profile)
      Object.assign(scope.loader.builtins, { include: Include, ...modules })
    })
    const host = ctx
    for (const module of [
      await import('@deepseek-ai/dsh-api-terminal-controller/typert'),
      await import('@deepseek-ai/dsh-api-session-controller/typert'),
      await import('@deepseek-ai/dsh-api-settings-controller/typert'),
      await import('@deepseek-ai/dsh-client-file-upload/typert'),
      await import('@deepseek-ai/dsh-commands/typert'),
      await import('@deepseek-ai/dsh-api-remote-access/typert'),
    ]) host.typert.register(module.TYPERT)
    expect([...host.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined)
      .map(entry => entry.options.id)).toEqual([])
    const agent = await host.agentLoop.create(SessionId('terminal-client-a'), {}, { cwd: root })
    const otherAgent = await host.agentLoop.create(SessionId('terminal-client-b'), {}, { cwd: root })
    let sequence = 0
    return { ctx: host, root, agent, otherAgent, processes: host.subprocess as ControlledProcesses,
      call: (name: string, args: object = {}) => host.tools.execute({ name, arguments: args, agent,
        signal: new AbortController().signal, callId: ToolCallId(`client-terminal-${++sequence}`) }),
      async dispose() { try { await host.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) } },
    }
  } catch (error) {
    try { await ctx?.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
    throw error
  }
}
