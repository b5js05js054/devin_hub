/** Real Loader composition; only an absent feature module is omitted for the initial business RED. */
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, FiberState, type Plugin } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projection from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import Worlds from '@deepseek-ai/dsh-execution-world'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Environment from '@deepseek-ai/dsh-experimental-environment'
import Selection from '@deepseek-ai/dsh-experimental-tool-environment'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import Access from '@deepseek-ai/dsh-api-remote-access'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { HostConnectionService, Peer } from '@deepseek-ai/dsh-client-connection'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { expect, onTestFinished } from 'vitest'

/** Load a real source module when present; errors in an existing module are never suppressed. */
export async function featureModule(relative: string): Promise<Plugin | undefined> {
  const url = new URL(relative, import.meta.url)
  if (!existsSync(url)) return undefined
  const namespace: unknown = await import(/* @vite-ignore */ url.href)
  const plugin = typeof namespace === 'object' && namespace !== null && 'default' in namespace ? namespace.default : namespace
  if (!isPlugin(plugin)) throw new TypeError('Feature module has no Cordis plugin entrypoint')
  return plugin
}

function isPlugin(value: unknown): value is Plugin {
  return typeof value === 'function'
    || (typeof value === 'object' && value !== null && 'apply' in value && typeof value.apply === 'function')
}

/** Boot test-owned cordis.yml, asserting every enabled base plugin actually activated. */
export async function load(ctx: Context, root: string, file: string, plugins: Record<string, Plugin>, rows: object[]): Promise<void> {
  const config = join(root, file + '.cordis.yml')
  await writeFile(config, JSON.stringify(rows))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, ...plugins })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) {
    if (!entry.options.disabled) expect(entry.fiber?.state, file + ': ' + entry.options.name).toBe(FiberState.ACTIVE)
  }
}

/** Current environment, selection and Gateway implementations; no login, SSH, or model request. */
export async function composition(enabled = true) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-environment-ui-'))
  const checkout = join(root, 'checkout')
  await mkdir(join(checkout, 'nested'), { recursive: true })
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  })
  const feature = await featureModule('../../src/index.ts')
  const plugins: Record<string, Plugin> = { agents: Agents, loop: Loop, sessions: Sessions, projections: Projection,
    prompt: Prompt, llm: Llm, tools: Tools, fs: Fs, processes: Processes, sandbox: Sandbox, policy: Policy,
    directory: Directory, worlds: Worlds, persistence: Persistence, environments: Environment, selection: Selection,
    gateway: Gateway, access: Access, typert: Typert, connection: { apply: (scope) => { new HostConnectionService(scope, []) } } }
  if (feature !== undefined) plugins.feature = feature
  await load(ctx, root, 'host', plugins, Object.keys(plugins).map(name => ({ name: 'cordis:' + name,
    ...(name === 'loop' ? { config: { agents: [] } } : name === 'policy' ? { config: { mode: 'read-only' } }
      : name === 'directory' ? { config: { defaultDirectory: root } }
        : name === 'persistence' ? { config: { root: join(root, 'sessions'), compression: 'none' } }
          : name === 'environments' ? { config: { hosts: [{ id: 'checkout', label: 'Checkout', kind: 'local', cwd: checkout }] } }
            : name === 'feature' ? { disabled: !enabled } : {}) })))
  ctx.typert.resources.register('session', { field: 'sessionId' })
  const agent = await ctx.agentLoop.create(SessionId('environment-owner'), {}, { cwd: root })
  const peer: PeerScope = new Peer(ctx, { principal: { kind: 'owner' } })
  const call = (method: string, args: Record<string, unknown> = {}, caller = peer) =>
    ctx.typertGateway.invoke({ peer: caller, namespace: 'environmentOption', method, args })
  return { ctx, root, checkout, agent, peer, call, featurePresent: feature !== undefined }
}
