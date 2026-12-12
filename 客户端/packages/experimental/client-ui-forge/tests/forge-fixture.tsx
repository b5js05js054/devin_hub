/// <reference types="node" />
/** Real Loader, Forge providers, managed processes and Git; only external CLI replies are controlled. */
import { execFile } from 'node:child_process'
import { access, mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { Context, FiberState, type Plugin } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import Forge from '@deepseek-ai/dsh-experimental-forge'
import * as GitHub from '@deepseek-ai/dsh-experimental-forge-github'
import * as GitLab from '@deepseek-ai/dsh-experimental-forge-gitlab'
import Worktrees from '@deepseek-ai/dsh-experimental-worktree'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import * as ClientGateway from '@deepseek-ai/dsh-api-gateway/client'
import * as ClientAccess from '@deepseek-ai/dsh-api-remote-access/client'
import type { ClientRemoteAccess } from '@deepseek-ai/dsh-api-remote-access/client'
import { TYPERT as accessTypes } from '@deepseek-ai/dsh-api-remote-access/typert'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as Resources from '@deepseek-ai/dsh-client-resources/client'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import { renderSessionArea } from '@deepseek-ai/dsh-client-ui-session/src/client/session-provider.tsx'
import type { PropsRenderSlots, ScopedStandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { validateTypertManifest } from '@deepseek-ai/dsh-typert-loader'
import { act, within } from '@testing-library/react'
import { expect, onTestFinished } from 'vitest'

const exec = promisify(execFile)

function Frame({ renderSlot }: PropsRenderSlots<'conversation.session.header.utilities'>) {
  return <main aria-label="Forge fixture">
    <h1>Forge fixture</h1>
    {renderSlot('conversation.session.header.utilities', {})}
  </main>
}

/** Missing production entries stay absent in RED; import errors in an existing entry must fail. */
export async function featureModule(relative: string): Promise<Plugin | undefined> {
  const url = new URL(relative, import.meta.url)
  try { await access(url) } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
  const module: unknown = await import(fileURLToPath(url))
  if (typeof module === 'object' && module !== null && 'default' in module && isPlugin(module.default)) return module.default
  if (isPlugin(module)) return module
  throw new Error('The existing Forge entry is not a Cordis plugin: ' + relative)
}

function isPlugin(value: unknown): value is Plugin {
  return typeof value === 'function'
    || (typeof value === 'object' && value !== null && 'apply' in value && typeof value.apply === 'function')
}

function isClientAccess(value: unknown): value is ClientRemoteAccess {
  return typeof value === 'object' && value !== null && 'source' in value && typeof value.source === 'function'
}

async function load(ctx: Context, directory: string, name: string, modules: Record<string, Plugin>, configs: Record<string, object> = {}) {
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, ...modules })
  const file = join(directory, name + '.cordis.yml')
  await writeFile(file, JSON.stringify(Object.keys(modules).map(key => ({ id: key, name: 'cordis:' + key,
    ...(configs[key] === undefined ? {} : { config: configs[key] }) }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
  await ctx.loader.await()
  for (const row of ctx.loader.entries()) expect(row.fiber?.state, name + ': ' + row.options.name).toBe(FiberState.ACTIVE)
}

/** Boot real Host and Client baselines before loading either missing feature entry. */
export async function forgeFixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-forge-panel-')))
  const repository = join(root, 'repository')
  const calls = join(root, 'cli-calls.jsonl')
  const cli = join(root, 'external-cli.mjs')
  const host = new Context()
  const client = new Context()
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  onTestFinished(async () => {
    try { await act(async () => { unmount?.(); await client.fiber.dispose() }) } finally {
      try { await host.fiber.dispose() } finally {
        container.remove()
        await rm(root, { recursive: true, force: true })
      }
    }
  })
  const git = (...args: string[]) => exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], { timeout: 15_000 })
  await mkdir(repository)
  await git('init', '-b', 'main', repository)
  await writeFile(join(repository, 'tracked.txt'), 'before\n')
  await git('-C', repository, 'add', 'tracked.txt')
  await git('-C', repository, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '-m', 'initial')
  await writeFile(join(repository, 'tracked.txt'), 'after\n')
  await writeFile(calls, '')
  await writeFile(cli, String.raw`import { appendFileSync } from 'node:fs';
const [family, ...args] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ family, args }) + '\n');
if (args[0] !== 'api' || args[args.indexOf('--method') + 1] !== 'GET' || args.some(arg => arg === 'login')) {
  throw new Error('Unexpected external action');
}
const endpoint = args.find(arg => arg.startsWith('repos/') || arg.startsWith('projects/'));
const sha = '1111111111111111111111111111111111111111';
const diff = 'diff --git a/tracked.txt b/tracked.txt\n--- a/tracked.txt\n+++ b/tracked.txt\n@@ -1 +1 @@\n-before\n+after\n';
const data = family === 'github'
  ? endpoint.endsWith('/check-runs') ? { check_runs: [{ name: 'unit', status: 'completed', conclusion: 'success', html_url: null }] }
    : endpoint.endsWith('/comments') ? [{ id: 1, body: '<script>untrusted-review</script>', user: { login: 'reviewer' }, html_url: null }]
      : args.includes('Accept: application/vnd.github.v3.diff') ? diff
        : { number: 7, title: 'PR fixture', state: 'open', draft: false, html_url: 'https://github.com/o/r/pull/7',
          head: { sha, ref: 'feature' }, base: { sha, ref: 'main' } }
  : endpoint.endsWith('/pipelines') ? [{ id: 10, status: 'success', web_url: null }]
    : endpoint.endsWith('/discussions') ? [{ id: 'thread-1', notes: [{ id: 1, body: 'MR discussion', author: { username: 'reviewer' }, resolvable: true, resolved: false }] }]
      : endpoint.endsWith('/changes') ? { diff_refs: { head_sha: sha }, changes: [{ old_path: 'tracked.txt', new_path: 'tracked.txt', diff: '@@ -1 +1 @@\n-before\n+after\n' }] }
        : { iid: 8, title: 'MR fixture', state: 'opened', draft: false, web_url: 'https://gitlab.com/g/r/-/merge_requests/8', sha,
          source_branch: 'feature', target_branch: 'main', diff_refs: { base_sha: sha, head_sha: sha } };
process.stdout.write(typeof data === 'string' ? data : JSON.stringify(data));
`)
  await load(host, root, 'host', { agents: Agents, loop: Loop, sessions: Sessions, projections: Projections, prompt: Prompt,
    llm: Llm, tools: Tools, fs: Fs, processes: Processes, sandbox: Sandbox, policy: Policy, directory: Directory, forge: Forge,
    github: GitHub, gitlab: GitLab, worktrees: Worktrees, typert: Typert, access: RemoteAccess, gateway: Gateway,
    connection: { apply: (ctx) => { new HostConnectionService(ctx, []) } },
    descriptors: { inject: ['typert'], apply: (ctx) => { ctx.typert.register(validateTypertManifest('@deepseek-ai/dsh-api-remote-access', accessTypes)) } },
  }, { loop: { agents: [] }, policy: { mode: 'danger-full-access', workspaceRoot: repository },
    directory: { defaultDirectory: repository },
    github: { command: [process.execPath, cli, 'github'] }, gitlab: { command: [process.execPath, cli, 'gitlab'] },
    worktrees: { nodeCommand: process.execPath } })
  const hostAccess: unknown = host.get('remoteAccess')
  const hostSessions: unknown = host.get('sessions')
  if (!(hostAccess instanceof RemoteAccess) || !(hostSessions instanceof Sessions))
    throw new Error('Expected the actual Host access and Session services.')
  const agent = await host.agentLoop.create(SessionId('forge-panel-owner'), {}, { cwd: repository })
  const peer = host.connection.createPeer({ principal: { kind: 'owner' } })
  const dispatch = host.connection.createSharedFetchHandler('/api')
  host.effect(() => host.typertGateway.registerRemoteEvents(signal => (async function* () {
    if (!signal.aborted) await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
  })(), { home: root }))
  const frame: Plugin = { inject: ['slots', 'remoteAccess'], apply(ctx: Context) {
    const access: unknown = ctx.get('remoteAccess')
    if (!isClientAccess(access)) throw new Error('Expected the actual Client access source.')
    const locale = new LocaleRuntime(ctx)
    ctx.provide('locale', locale)
    locale.setLocale('en')
    ctx.slots.installLocale(locale)
    const current: ScopedStandardSourceBinding = { key: agent.id, ctx, hooks: {}, props: { sessionId: agent.id },
      keyedHooks: { access: action => access.source('session', agent.id, action ?? '') } }
    const binding = { getSnapshot: () => current, subscribe: () => () => {} }
    ctx.slots.installScope('session', { current: binding, bindingSource: () => binding, renderArea: renderSessionArea })
    ctx.slots.register({ name: 'root', children: {
      'conversation.session.header.utilities': { kind: 'list', scope: 'session' },
    } }, Frame)
  } }
  await load(client, root, 'client-base', { typert: Typert, gateway: ClientGateway, access: ClientAccess, resources: Resources,
    renderer: Renderer, frame, connection: { apply(ctx) {
      installConnection(ctx, { interactions: 'answer', transport: { ownsHost: true, rpc: createWebConnectionRpc(
        (input, init) => dispatch.fetch(new Request(new URL(input, 'http://127.0.0.1/'), init), peer),
        async function* (endpoint, payload, signal, uplink) {
          yield* await host.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty(), peer, signal)
        },
      ) } })
    } },
  })
  const mount = async () => { await act(async () => { unmount = client.uiRenderer.mount(container) }) }
  const addFeature = async (ctx: Context, relative: string, id: string) => {
    const plugin = await featureModule(relative)
    if (plugin === undefined) return undefined
    ctx.loader.builtins[id] = plugin
    const entryId = await ctx.loader.create({ name: 'cordis:' + id })
    await ctx.loader.await()
    for (const runtime of ctx.registry.values()) for (const fiber of runtime.fibers) await fiber.await()
    const entry = [...ctx.loader.entries()].find(row => row.id === entryId)
    if (entry?.fiber === undefined) throw new Error('Expected feature Loader fiber: ' + id)
    expect(entry.fiber.state).toBe(FiberState.ACTIVE)
    return entry
  }
  return { host, hostAccess, hostSessions, client, agent, peer, root, repository, calls, container,
    view: within(container), mount, git, addFeature }
}

async function* empty(): AsyncIterable<never> {}
