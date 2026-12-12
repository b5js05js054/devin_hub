/** Creator output cannot install code until the generated package is validated. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfileManifest, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import LlmRuntime, { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Access from '@deepseek-ai/dsh-api-remote-access'
import LocalFs from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Subagents, { type SubagentProvider } from '@deepseek-ai/dsh-subagent'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import ActionCards from '@deepseek-ai/dsh-client-ui-action-cards'
import type { ActionCardId } from '@deepseek-ai/dsh-client-ui-action-cards/types'
import * as creation from '../src/index.ts'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, onTestFinished } from 'vitest'
import { validateGeneratedBundle } from '../src/generated-bundle.ts'

async function fixture() {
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
  await writeFile(join(dir, 'cordis.yml'), [
    '- name: cordis:sessions', '- name: cordis:projections', '- name: cordis:llm', '- name: cordis:systemPrompt',
    '- name: cordis:tools', '- name: cordis:agents', '- name: cordis:loop', '  config: { agents: [] }',
    '- name: cordis:access', '- name: cordis:cards', '- name: cordis:manager', '- name: cordis:fs', '- name: cordis:directory',
    '- name: cordis:subagents', '- name: cordis:provider', '- name: cordis:creation',
  ].join('\n'))
  const ctx = await boot('creation', join(dir, 'cordis.yml'), [], (ctx) => {
    owner = ctx
    ctx.provide('profileContext', profile)
    Object.assign(ctx.loader.builtins, { sessions: Sessions, projections: Projections, llm: LlmRuntime, systemPrompt: SystemPrompt,
      tools: Tools, agents: AgentRegistry, loop: AgentLoop, access: Access, cards: ActionCards, manager: PluginManager, fs: LocalFs,
      directory: WorkingDirectory, subagents: Subagents, creation,
      provider: { inject: ['subagents'], apply(ctx: Context) { ctx.subagents.registerProvider(provider) } },
    })
  })
  const { agent } = await ctx.agents.create({ sessionId: SessionId('creation-root'), meta: { cwd: home } })
  return { ctx, agent, dir, generations: () => generations }
}

it('creates a validated real profile dependency and derives Undo and Restore from real manager receipts', async () => {
  const { ctx, agent, dir, generations } = await fixture()
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'create_personalized_page', title: 'Personal page', brief: 'Review this page',
      details: { slot: 'page' } }) + '\n```' }] })
  agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const cardId = message.id as ActionCardId
  expect(generations()).toBe(0)
  expect(Object.keys(readProfileManifest('test', dir).dependencies ?? {})).toHaveLength(0)
  expect(await ctx.actionCards.act(agent, cardId, 'create', { slot: 'page' })).toMatchObject({ status: 'accepted' })
  await expect.poll(() => ctx.actionCards.view(agent.session).decisions[cardId]?.phase).toBe('installed')
  const bundle = (await ctx.pluginManager.listBundles()).find(bundle => bundle.name.startsWith('@dsh-local/view-') && bundle.installed)
  expect(bundle?.enabled).toBe(true)
  expect(generations()).toBe(1)
  expect(await ctx.actionCards.act(agent, cardId, 'undo')).toMatchObject({ status: 'settled', decision: { phase: 'removed' } })
  expect((await ctx.pluginManager.listBundles()).some(bundle => bundle.name.startsWith('@dsh-local/view-') && bundle.installed)).toBe(false)
  expect(await ctx.actionCards.act(agent, cardId, 'restore')).toMatchObject({ status: 'settled', decision: { phase: 'installed' } })
  expect((await ctx.pluginManager.listBundles()).some(bundle => bundle.name.startsWith('@dsh-local/view-') && bundle.installed)).toBe(true)
  expect(generations()).toBe(1)
})

it('accepts a built insert-only package and refuses a patch editing existing entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-creation-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'lib'))
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@dsh-local/view-test', version: '1.0.0', exports: { '.': './lib/index.js' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  await writeFile(join(root, 'lib', 'index.js'), 'export function apply() {}')
  await writeFile(join(root, 'cordis.patch.yml'), '[{"insert":[{"id":"@dsh-local/view-test:page","name":"@dsh-local/view-test"}]}]')
  await expect(validateGeneratedBundle(root, '@dsh-local/view-test')).resolves.toBeUndefined()
  await writeFile(join(root, 'cordis.patch.yml'), '[{"id":"existing","disabled":true}]')
  await expect(validateGeneratedBundle(root, '@dsh-local/view-test')).rejects.toThrow()
})
