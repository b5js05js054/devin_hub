/** Real admitted-card services and profile manager; only Creator and pnpm I/O are external fixtures. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Access from '@deepseek-ai/dsh-api-remote-access'
import LocalFs from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Subagents, { type SubagentProvider } from '@deepseek-ai/dsh-subagent'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import ActionCards from '@deepseek-ai/dsh-client-ui-action-cards'
import * as creation from '../src/index.ts'
import PluginRecommendations from '@deepseek-ai/dsh-client-ui-plugin-recommendations'
import * as sdk from '@deepseek-ai/dsh-subagent-dsh-sdk'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { onTestFinished } from 'vitest'

export async function actionFixture(useSdk = false) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-create-profile-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); await rm(home, { recursive: true, force: true }) })
  const dir = join(home, 'profile')
  initProfile(dir, [])
  await writeFile(join(home, 'package.json'), '{"name":"installation","dependencies":{}}')
  const command = join(home, 'package-manager.mjs')
  await writeFile(command, [
    "import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'",
    "import { join, dirname } from 'node:path'",
    'const [action, spec] = process.argv.slice(2)',
    "if (action === 'config') { console.log('https://registry.npmjs.org/'); process.exit(0) }",
    "const path = join(process.cwd(), 'package.json')",
    "const profile = JSON.parse(await readFile(path, 'utf8'))",
    "if (action === 'add') {",
    "  const source = spec.replace(/^file:/u, '')",
    "  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))",
    "  if (!new RegExp('^@dsh-local/view-[a-z0-9-]+$', 'u').test(manifest.name)) throw new Error('Unexpected package')",
    "  const target = join(process.cwd(), 'node_modules', manifest.name)",
    '  await mkdir(dirname(target), { recursive: true })',
    '  await cp(source, target, { recursive: true, force: false, errorOnExist: true })',
    "  profile.dependencies = { ...profile.dependencies, [manifest.name]: 'file:' + source }",
    "} else if (action === 'remove') {",
    "  if (!new RegExp('^@dsh-local/view-[a-z0-9-]+$', 'u').test(spec)) throw new Error('Unexpected removal')",
    '  delete profile.dependencies[spec]',
    "  await rm(join(process.cwd(), 'node_modules', spec), { recursive: true, force: true })",
    "} else throw new Error('Unexpected package-manager command: ' + action)",
    'await writeFile(path, JSON.stringify(profile))',
  ].join('\n'))
  let generations = 0
  const provider: SubagentProvider = { name: 'spawn', inheritsParentContext: false,
    capabilities: { agentOptions: false, agentPreset: true, outputSchema: true, depthLimit: true },
    async start(request) {
      generations++
      const text = request.prompt.find(part => part.type === 'text')
      if (text?.type !== 'text') throw new Error('Missing Creator prompt')
      const task = JSON.parse(text.text) as { directory: string; packageName: string }
      await mkdir(join(task.directory, 'lib'), { recursive: true })
      await writeFile(join(task.directory, 'package.json'), JSON.stringify({ name: task.packageName, version: '1.0.0',
        type: 'module', exports: { '.': './lib/index.js' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
      await writeFile(join(task.directory, 'lib', 'index.js'), 'export function apply() {}')
      await writeFile(join(task.directory, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: task.packageName + ':page', name: task.packageName }] }]))
      return { id: SessionId(`generated-${generations}`), result: Promise.resolve({ output: [], structured: { ready: true }, stopReason: 'completed' }),
        dispose: () => Promise.resolve() }
    } }
  const profile: ProfileContext = { name: 'creation', dir, home, cwd: home, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), startedBundles: [], overlays: [], telemetryDisabledEnv: undefined,
    packageManager: { command: process.execPath, args: [command] } }
  const childHome = join(home, 'child-home')
  const childDir = join(childHome, 'profiles', 'creator')
  if (useSdk) {
    initProfile(childDir, [])
    const source = (path: string): string => new URL(path, import.meta.url).href
    await writeFile(join(childDir, 'cordis.patch.yml'), JSON.stringify([{ insert: [
      { id: 'sessions', name: source('../../../core/session/src/index.ts') },
      { id: 'projections', name: source('../../../session/session-projection/src/index.ts') },
      { id: 'llm', name: source('../../../llm/llm/src/index.ts') },
      { id: 'prompt', name: source('../../../core/system-prompt/src/index.ts') },
      { id: 'tools', name: source('../../../core/tools/src/index.ts') },
      { id: 'agents', name: source('../../../core/agent/src/index.ts') },
      { id: 'loop', name: source('../../../core/agent-loop/src/index.ts'), config: { agents: [] } },
      { id: 'fs', name: source('../../../fs/fs-local/src/index.ts') },
      { id: 'directory', name: source('../../../session/working-directory/src/index.ts') },
      { id: 'sdk-app', name: source('../../../bundle/sdk-app/src/index.ts'), config: { profile: 'creator' } },
      { id: 'sdk-server', name: source('../../../sdk/server/src/index.ts'), inject: ['sdkAppStartup', 'loader'] },
      { id: 'model', name: source('./fixtures/creator-model.ts') },
    ] }]))
  }
  await writeFile(join(dir, 'cordis.yml'), [
    '- name: cordis:sessions', '- name: cordis:projections', '- name: cordis:llm', '- name: cordis:systemPrompt',
    '- name: cordis:tools', '- name: cordis:agents', '- name: cordis:loop', '  config: { agents: [] }',
    '- name: cordis:access', '- name: cordis:cards', '- name: cordis:manager', '- name: cordis:fs', '- name: cordis:directory',
    '- name: cordis:subagents', '- name: cordis:provider', '- name: cordis:recommendations', '- name: cordis:creation',
    ...useSdk ? ['  config: { provider: dsh-sdk, agentPreset: cordis }'] : [],
  ].join('\n'))
  const ctx = await boot('creation', join(dir, 'cordis.yml'), [], (ctx) => {
    owner = ctx
    ctx.provide('profileContext', profile)
    Object.assign(ctx.loader.builtins, { sessions: Sessions, projections: Projections, llm: LlmRuntime, systemPrompt: SystemPrompt,
      tools: Tools, agents: AgentRegistry, loop: AgentLoop, access: Access, cards: ActionCards, manager: PluginManager, fs: LocalFs,
      directory: WorkingDirectory, subagents: Subagents, creation, recommendations: PluginRecommendations,
      provider: useSdk ? { inject: ['subagents'], apply(ctx: Context) {
        return sdk.apply(ctx, sdk.Config({ providerName: 'dsh-sdk', profile: 'creator', patches: [], dshHome: childHome,
          dshBin: fileURLToPath(new URL('../../../../apps/cli/src/bin.ts', import.meta.url)),
          provider: 'creator-fixture', model: 'creator-fixture', env: {
            NODE_OPTIONS: '--import=' + import.meta.resolve('tsx/esm'),
            TSX_TSCONFIG_PATH: fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url)),
            DSH_TEST_CREATOR_RUNS: join(home, 'sdk-creator-runs'),
          },
        }))
      } } : { inject: ['subagents'], apply(ctx: Context) { ctx.subagents.registerProvider(provider) } },
    })
  })
  const { agent } = await ctx.agents.create({ sessionId: SessionId('creation-root'), meta: { cwd: home } })
  return { ctx, agent, dir, home, generations: () => generations }
}
