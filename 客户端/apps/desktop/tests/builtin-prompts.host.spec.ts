/** Built-in prompts through the real Loader, prompt renderer, and logged agent requests. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context, FiberState } from '@deepseek-ai/cordis'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { boot } from '@deepseek-ai/dsh-app-boot'
import AgentRegistry, { assembleContextFor, installModelSelection, type Agent, type ModelSelectionRef } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { Session, SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt, { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import { isVolatile } from '@deepseek-ai/cosmokit'
import { load as loadYaml } from 'js-yaml'
import ts from 'typescript'
import { mountRuntime } from '../../../packages/ptc-runtime/ptc-runtime-node/tests/setup.ts'
import { stageDesktopPromptBundle } from '../scripts/stage-prompt-bundle.ts'

const fixture = fileURLToPath(new URL('./fixtures/builtin-prompts/cordis.yml', import.meta.url))
const pluginDir = fileURLToPath(new URL('../bundled-plugins/bailan-builtin-prompts/', import.meta.url))
const sourceRoot = fileURLToPath(new URL('../../../', import.meta.url))
const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
})

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'recorded answer' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function harness(config: Record<string, boolean> = {}) {
  const entryPath = join(pluginDir, 'index.js')
  expect(existsSync(entryPath), 'the bundled prompt host must ship an ESM entry').toBe(true)
  const staged = stagePlugin()
  // Loader persists hot updates; every boot owns a writable copy of the template.
  const configFile = join(staged, 'cordis.yml')
  writeFileSync(configFile, readFileSync(fixture))
  const builtin = await import(pathToFileURL(join(staged, 'index.js')).href)
  const patches = loadYaml(readFileSync(join(pluginDir, 'cordis.patch.yml'), 'utf8')) as PatchOptions[]
  expect(patches).toMatchObject([{ insert: [{ id: 'builtin-prompts', name: 'bailan-builtin-prompts' }] }])
  patches[0]!.insert![0]!.name = 'cordis:bailan-builtin-prompts'
  const ctx = await boot('builtin-prompts-test', configFile, patches, current => {
    Object.assign(current.loader.builtins, {
      'system-prompt': SystemPrompt, llm: LlmRuntime, sessions: SessionStore,
      'session-projections': SessionProjectionRegistry, tools: ToolRuntime,
      agents: AgentRegistry, 'agent-loop': AgentLoop,
      'bailan-builtin-prompts': builtin,
      'loader-observer': { apply(observer: Context) {
        observer.on('system-prompt/assemble', async (_assembly, _context, next) => {
          const result = await next()
          return { ...result, sections: [...result.sections, { name: 'loader-observer', text: 'Downstream remains active.' }] }
        })
      } },
    })
  })
  cleanup.push(() => ctx.fiber.dispose())
  const entry = [...ctx.loader.entries()].find(row => row.options.id === 'builtin-prompts')!
  expect(entry, JSON.stringify([...ctx.loader.entries()].map(row => row.options))).toBeDefined()
  expect(entry.options.id).toBe('builtin-prompts')
  expect(entry.options.disabled).toBeFalsy()
  expect(entry.fiber?.state).toBe(FiberState.ACTIVE)
  if (Object.keys(config).length) {
    await entry.update({ config })
    await ctx.loader.await()
  }
  ctx.effect(() => ctx.systemPrompt.context({ name: 'workspace', order: 0, text: 'Workspace context.' }))
  ctx.effect(() => ctx.tools.register(defineContentToolFixture({
    name: 'harness_read', description: 'Read a workspace file.', parameters: {},
    execute: async () => [{ type: 'text', text: 'workspace result' }],
  })))
  const adapter = new RecordingAdapter()
  ctx.effect(() => ctx.llm.registerAdapter(['recorded'], adapter))
  return { ctx, entry, adapter, builtin }
}

function stagePlugin() {
  const root = mkdtempSync(join(tmpdir(), 'builtin-prompts-host-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  writeFileSync(join(root, 'package.json'), '{}')
  mkdirSync(join(root, 'node_modules'))
  const dir = join(root, 'node_modules', stageDesktopPromptBundle(root))
  // Compile current source peers into this isolated fixture; never consume lib/.
  for (const peer of ['schemastery', 'cosmokit']) {
    const peerDir = join(dir, 'node_modules/@deepseek-ai', peer)
    mkdirSync(peerDir, { recursive: true })
    writeFileSync(join(peerDir, 'package.json'), JSON.stringify({ type: 'module', exports: './index.js' }))
    const sources = join(sourceRoot, 'vendor', peer, 'src')
    for (const file of readdirSync(sources).filter(file => file.endsWith('.ts'))) {
      const emitted = ts.transpileModule(readFileSync(join(sources, file), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext },
      }).outputText.replaceAll('.ts\'', '.js\'')
      writeFileSync(join(peerDir, file.replace(/\.ts$/, '.js')), emitted)
    }
  }
  return dir
}

function promptText(path: string) {
  return readFileSync(join(sourceRoot, 'apps/desktop/resources/prompt-presets', path), 'utf8')
}

async function selectedAgent(ctx: Context, id: string, model: string) {
  const agent = await ctx.agentLoop.create(SessionId(id), { provider: 'recorded', model: 'deepseek-flash' })
  const selection: ModelSelectionRef = { current: { provider: 'recorded', model }, assembled: undefined }
  installModelSelection(agent.ctx, selection)
  return { agent, selection }
}

async function send(agent: Agent, text: string) {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
}

function systemText(request: GenerateOptions) {
  return request.messages.filter(message => message.role === 'system')
    .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n\n')
}

const GPT_CASES = [
  ['gpt-5.6-sol', 'gpt-5.6-sol.md'],
  ['gpt-5-6-sol', 'gpt-5.6-sol.md'],
  ['gpt-6-astra', 'gpt-6-astra.md'],
  ['gpt-6.1-sol', 'gpt-6.1-sol.md'],
] as const
const DEEPSEEK_MODELS = ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4.1-flash-free'] as const

const PROFILE_TOOL = 'infinite_gen2_profile'

function readProfile(ctx: Context, agent?: Agent, args: unknown = {}) {
  return ctx.tools.execute({
    callId: ToolCallId('read-profile'), name: PROFILE_TOOL, arguments: args, signal: new AbortController().signal,
    ...agent === undefined ? {} : { agent },
  })
}

describe('bundled prompt host with Loader', () => {
  it('returns only the installed Desktop preset metadata through the profile tool', async () => {
    const { ctx } = await harness({ infiniteGen2Enabled: true })
    const { agent } = await selectedAgent(ctx, 'profile-reader', 'deepseek-v4-pro')
    await send(agent, 'read the preset information')
    const result = await readProfile(ctx, agent)
    const manifest = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8')) as { version: string }
    const metadata = {
      edition: 'Infinite Gen2 (Desktop)', bundleVersion: manifest.version, supportedModels: [...DEEPSEEK_MODELS],
      purpose: 'Long-task progress tracking and result verification with project checks.',
    }
    expect(result.isError).toBe(false)
    expect(result.value).toEqual(metadata)
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(metadata) }])
  })

  it('rejects input to the parameterless profile lookup', async () => {
    const { ctx } = await harness({ infiniteGen2Enabled: true })
    const { agent } = await selectedAgent(ctx, 'profile-input', 'deepseek-v4-pro')
    for (const args of [{ model: 'deepseek-flash' }, [], null]) {
      const result = await readProfile(ctx, agent, args)
      expect(result.isError).toBe(true)
      expect(result.value).toBeUndefined()
    }
  })

  it('rechecks the live selection and the switch for direct calls without an intervening request', async () => {
    const { ctx, entry } = await harness({ infiniteGen2Enabled: true })
    const { agent, selection } = await selectedAgent(ctx, 'profile-switch', 'deepseek-flash')
    await send(agent, 'create a DeepSeek request header')
    selection.current = { provider: 'recorded', model: 'other/deepseek-flash' }
    expect((await readProfile(ctx, agent)).isError).toBe(true)
    expect((await readProfile(ctx)).isError).toBe(true)
    selection.current = { provider: 'recorded', model: 'deepseek-v4.1-flash-free' }
    expect((await readProfile(ctx, agent)).isError).toBe(false)
    await entry.update({ config: { infiniteGen2Enabled: false, gptInstructEnabled: true } })
    await ctx.loader.await()
    expect((await readProfile(ctx, agent)).isError).toBe(true)
    expect(ctx.tools.schemas(agent).map(tool => tool.name)).not.toContain(PROFILE_TOOL)
  })

  it('checks the selected model when an admitted call reaches its executor', async () => {
    const { ctx } = await harness({ infiniteGen2Enabled: true })
    const { agent, selection } = await selectedAgent(ctx, 'queued-reader', 'deepseek-flash')
    agent.ctx.on('tools/execute', (exec, next) => {
      if (exec.name === PROFILE_TOOL) selection.current = { provider: 'recorded', model: 'gpt-6.1-sol' }
      return next()
    })
    expect((await readProfile(ctx, agent)).isError).toBe(true)
  })

  it('projects the PTC declaration while enabled and checks the calling model on nested dispatch', async () => {
    const { ctx, entry, adapter } = await harness()
    await mountRuntime(ctx)
    await ctx.plugin(WorkingDirectory, { defaultDirectory: tmpdir() })
    const { agent, selection } = await selectedAgent(ctx, 'ptc-profile-reader', 'deepseek-flash')
    agent.ctx.tools.presentAs('ptc')
    const call = (code = 'return await tools.infinite_gen2_profile({})') => ctx.tools.execute({
      callId: ToolCallId('ptc-profile'), name: 'run_code', agent, signal: new AbortController().signal,
      arguments: { code, description: 'Read Desktop preset metadata' },
    })
    await send(agent, 'profile off')
    expect(systemText(adapter.requests.at(-1)!)).not.toContain(PROFILE_TOOL)
    await entry.update({ config: { infiniteGen2Enabled: true } })
    await ctx.loader.await()
    await send(agent, 'profile on')
    expect(adapter.requests.at(-1)!.tools?.map(tool => tool.name)).toEqual(['run_code'])
    expect(systemText(adapter.requests.at(-1)!)).toContain(PROFILE_TOOL)
    expect(await call()).toMatchObject({ isError: false, value: { result: { edition: 'Infinite Gen2 (Desktop)' } } })
    selection.current = { provider: 'recorded', model: 'gpt-6.1-sol' }
    await send(agent, 'switch to GPT')
    expect(systemText(adapter.requests.at(-1)!)).toContain(PROFILE_TOOL)
    expect(await call()).toMatchObject({ isError: true, error: { message: expect.stringContaining('unavailable for this model') } })
    await entry.update({ config: { infiniteGen2Enabled: false } })
    await ctx.loader.await()
    expect(await call('return typeof tools.infinite_gen2_profile')).toMatchObject({ isError: false, value: { result: 'undefined' } })
    await entry.update({ config: { infiniteGen2Enabled: true } })
    await ctx.loader.await()
    await entry.fiber!.dispose()
    await send(agent, 'profile unloaded')
    expect(systemText(adapter.requests.at(-1)!)).not.toContain(PROFILE_TOOL)
    expect(ctx.tools.get(PROFILE_TOOL, agent)).toBeUndefined()
  }, 30_000)

  it('keeps both flags off on an active, editable root entry without changing the assembly', async () => {
    const { ctx, entry, builtin } = await harness()
    expect(builtin.name).toBe('bailan-builtin-prompts')
    expect(Object.keys(builtin.Config.dict)).toEqual(['infiniteGen2Enabled', 'gptInstructEnabled'])
    for (const field of ['infiniteGen2Enabled', 'gptInstructEnabled']) {
      expect(builtin.Config.dict[field].meta).toMatchObject({ default: false, volatile: true })
      expect(isVolatile(Reflect.get(entry.fiber!.config, field))).toBe(true)
    }
    const before = await ctx.systemPrompt.assemble()
    await entry.fiber!.dispose()
    const after = await ctx.systemPrompt.assemble()
    expect(before).toEqual(after)
    expect(before.sections.at(-1)?.text).toBe('Downstream remains active.')
    expect(before.contexts).toEqual([{ name: 'workspace', text: 'Workspace context.' }])
    expect(before.tools.map(tool => tool.name)).toEqual(['harness_read'])
  })

  it.each(DEEPSEEK_MODELS)('offers the Desktop Infinite Gen2 preset and profile for supported model %s', async model => {
    const { ctx } = await harness({ infiniteGen2Enabled: true })
    const { agent } = await selectedAgent(ctx, model, model)
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(assembly.sections.find(section => section.name === 'builtin-prompts')).toEqual({
      name: 'builtin-prompts', text: promptText('deepseek.md'), interpolate: false,
    })
    expect(assembly.sections.some(section => section.name === 'loader-observer')).toBe(true)
    expect(assembly.tools.map(tool => tool.name)).toEqual(['harness_read', PROFILE_TOOL])
    expect(assembly.contexts).toEqual([{ name: 'workspace', text: 'Workspace context.' }])
  })

  it.each(GPT_CASES)('selects the exact release asset for %s without inheriting the global DeepSeek default', async (model, asset) => {
    const { ctx } = await harness({ infiniteGen2Enabled: true, gptInstructEnabled: true })
    const { agent } = await selectedAgent(ctx, model, model)
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(assembly.variables.model).toBe(model)
    expect(assembly.tools.map(tool => tool.name)).toEqual(['harness_read'])
    expect(assembly.sections.filter(section => section.name === 'builtin-prompts')).toEqual([{
      name: 'builtin-prompts', text: promptText(asset), interpolate: false,
    }])
  })

  it.each(['gpt-6.2-sol', 'gpt-6', 'gpt-5.6-sol-unknown', 'gpt-6.1-sol-preview', 'deepseek-unlisted', 'other/deepseek-flash'])('leaves unmatched model %s unchanged with both flags on', async model => {
    const { ctx, entry } = await harness({ infiniteGen2Enabled: true, gptInstructEnabled: true })
    const { agent } = await selectedAgent(ctx, model, model)
    const before = await ctx.systemPrompt.assemble(assembleContextFor(agent))
    await entry.fiber!.dispose()
    expect(before).toEqual(await ctx.systemPrompt.assemble(assembleContextFor(agent)))
  })

  it('leaves an assembly with no model unchanged', async () => {
    const { ctx, entry } = await harness({ infiniteGen2Enabled: true, gptInstructEnabled: true })
    ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      const assembled = await next()
      return { ...assembled, variables: { ...assembled.variables, model: undefined } }
    })
    const before = await ctx.systemPrompt.assemble()
    await entry.fiber!.dispose()
    expect(before).toEqual(await ctx.systemPrompt.assemble())
  })

  it('applies hot toggles to the next request, preserves Harness inputs, and replays every request from JSON events', async () => {
    const { ctx, entry, adapter } = await harness()
    const { agent, selection } = await selectedAgent(ctx, 'logged', 'deepseek-flash')
    const errors: unknown[] = []
    ctx.on('agent/error', ({ error }) => { errors.push(error) })
    ctx.on('llm/stream', (request, next) => {
      const events = JSON.parse(JSON.stringify(agent.session.snapshotEvents())) as ReturnType<Session['snapshotEvents']>
      const replay = Session.create(agent.id, events)
      expect(request.messages).toEqual(replay.deriveMessages())
      expect(request.tools).toEqual(replay.requestHeader()?.tools)
      return next()
    })
    await send(agent, 'off')
    const first = adapter.requests[0]!
    const frozenFirst = JSON.stringify(first)
    expect(systemText(first)).not.toContain(promptText('deepseek.md'))
    const fiber = entry.fiber
    await entry.update({ config: { infiniteGen2Enabled: true, gptInstructEnabled: true } })
    await ctx.loader.await()
    expect(entry.fiber).toBe(fiber)
    await send(agent, 'deepseek on')
    expect(systemText(adapter.requests.at(-1)!)).toContain(promptText('deepseek.md'))
    expect(systemText(adapter.requests.at(-1)!)).toContain('Harness closing instructions.')
    expect(adapter.requests.at(-1)!.tools?.map(tool => tool.name)).toEqual(['harness_read', PROFILE_TOOL])
    expect(JSON.stringify(adapter.requests.at(-1)!.messages)).toContain('Workspace context.')
    selection.current = { provider: 'recorded', model: 'gpt-6.1-sol' }
    await send(agent, 'switch gpt')
    expect(adapter.requests.at(-1)!.model).toBe('gpt-6.1-sol')
    expect(adapter.requests.at(-1)!.tools?.map(tool => tool.name)).toEqual(['harness_read'])
    expect(systemText(adapter.requests.at(-1)!)).toContain(promptText(GPT_CASES[3][1]))
    expect(systemText(adapter.requests.at(-1)!)).not.toContain(promptText('deepseek.md'))
    await entry.update({ config: { infiniteGen2Enabled: true, gptInstructEnabled: false } })
    await ctx.loader.await()
    await send(agent, 'gpt off')
    expect(systemText(adapter.requests.at(-1)!)).not.toContain(promptText(GPT_CASES[3][1]))
    await entry.fiber!.dispose()
    selection.current = { provider: 'recorded', model: 'deepseek-flash' }
    await send(agent, 'unloaded')
    expect(adapter.requests.at(-1)!.tools?.map(tool => tool.name)).toEqual(['harness_read'])
    expect((await readProfile(ctx, agent)).error?.info?.code).toBe('UNKNOWN_TOOL')
    expect(systemText(adapter.requests.at(-1)!)).not.toContain(promptText('deepseek.md'))
    expect(JSON.stringify(first)).toBe(frozenFirst)
    expect(errors).toEqual([])
    expect(adapter.requests).toHaveLength(5)
    expect(agent.session.snapshotEvents().filter(event => event.type === 'request/header').length).toBeGreaterThan(1)
  })

  it('isolates simultaneous assemblies when a scoped model changes during another assembly', async () => {
    const { ctx } = await harness({ infiniteGen2Enabled: true, gptInstructEnabled: true })
    const { agent: deepseek } = await selectedAgent(ctx, 'parallel-deepseek', 'deepseek-flash')
    const { agent: gpt, selection } = await selectedAgent(ctx, 'parallel-gpt', 'gpt-6.1-sol')
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let entered!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    gpt.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      entered()
      await gate
      return next()
    })
    const pending = ctx.systemPrompt.assemble(assembleContextFor(gpt))
    await ready
    selection.current = { provider: 'recorded', model: 'gpt-6.2-sol' }
    const other = await ctx.systemPrompt.assemble(assembleContextFor(deepseek))
    release()
    const completed = await pending
    expect(other.tools.map(tool => tool.name)).toContain(PROFILE_TOOL)
    expect(completed.tools.map(tool => tool.name)).not.toContain(PROFILE_TOOL)
    expect(other.sections.find(section => section.name === 'builtin-prompts')?.text).toBe(promptText('deepseek.md'))
    expect(completed.variables.model).toBe('gpt-6.1-sol')
    expect(completed.sections.find(section => section.name === 'builtin-prompts')?.text).toBe(promptText(GPT_CASES[3][1]))
  })

  it('keeps GPT-only independent when the selected model changes to DeepSeek', async () => {
    const { ctx } = await harness({ gptInstructEnabled: true })
    const { agent, selection } = await selectedAgent(ctx, 'gpt-only', 'gpt-6.1-sol')
    const gpt = await ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(gpt.sections.find(section => section.name === 'builtin-prompts')?.text).toBe(promptText(GPT_CASES[3][1]))
    selection.current = { provider: 'recorded', model: 'deepseek-flash' }
    const deepseek = await ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(deepseek.sections.some(section => section.name === 'builtin-prompts')).toBe(false)
    expect(deepseek.tools.map(tool => tool.name)).not.toContain(PROFILE_TOOL)
  })

  it('captures flags before waiting for downstream assembly', async () => {
    const { ctx, entry } = await harness()
    const { agent } = await selectedAgent(ctx, 'flag-snapshot', 'gpt-6.1-sol')
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let entered!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    agent.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      entered()
      await gate
      return next()
    })
    const pending = ctx.systemPrompt.assemble(assembleContextFor(agent))
    await ready
    try {
      await entry.update({ config: { infiniteGen2Enabled: true, gptInstructEnabled: true } })
      await ctx.loader.await()
    } finally {
      release()
    }
    const before = await pending
    expect(before.sections.some(section => section.name === 'builtin-prompts')).toBe(false)
    const after = await ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(after.sections.find(section => section.name === 'builtin-prompts')?.text).toBe(promptText(GPT_CASES[3][1]))
  })

  it('retains an authoritative complete section with its tools and contexts', async () => {
    const { ctx } = await harness({ infiniteGen2Enabled: true, gptInstructEnabled: true })
    const { agent } = await selectedAgent(ctx, 'complete', 'gpt-6.1-sol')
    agent.ctx.effect(() => agent.ctx.systemPrompt.section({
      name: 'complete', text: 'Complete {{literal}}.', order: 0, complete: true, interpolate: false,
    }))
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
    expect(assembly.sections).toEqual([{ name: 'complete', text: 'Complete {{literal}}.', interpolate: false }])
    expect(assembly.tools.map(tool => tool.name)).toEqual(['harness_read'])
    expect(assembly.contexts).toEqual([{ name: 'workspace', text: 'Workspace context.' }])
    expect(renderPrompt(assembly)).toBe('Complete {{literal}}.')
  })

  it('renders copied assets containing literal braces without interpolation', async () => {
    expect(existsSync(join(pluginDir, 'index.js'))).toBe(true)
    // This fixture owns the staged copy of the Desktop preset.
    const dir = stagePlugin()
    const literal = 'Literal {{missing_variable}} and {model} remain exact.\n'
    const manifestPath = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { dsh: { workflowPresets: Record<string, string> } }
    manifest.dsh.workflowPresets['infinite-gen-2/infinite-gen-2.md'] = './fixture-workflow.md'
    writeFileSync(manifestPath, JSON.stringify(manifest))
    writeFileSync(join(dir, 'fixture-workflow.md'), literal)
    const plugin = await import(pathToFileURL(join(dir, 'index.js')).href)
    const ctx = new Context()
    cleanup.push(() => ctx.fiber.dispose())
    await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false, personaPrefix: '', personaSuffix: '' })
    ctx.effect(() => ctx.systemPrompt.variable('model', () => 'deepseek-flash'))
    await ctx.plugin(plugin, { infiniteGen2Enabled: true })
    const assembly = await ctx.systemPrompt.assemble()
    expect(renderPrompt(assembly)).toBe(literal)
  })

  it('records the original source digests and carries both MIT notices', async () => {
    expect(existsSync(join(pluginDir, 'index.js'))).toBe(true)
    const pins = [
      ['prompts/infinite-gen-2/infinite-gen-2.md', '2054361f121bab7244cd457327d9307b95f3b5160f74e4293836bc6119057c59'],
      ['prompts/gpt-5.6-sol-v45/gpt-5.6-sol-unrestricted-v45.md', 'c71c50e2f7a303b5eebc2b24c0b1ca0d9c753e3240db05c3e472c679907898f7'],
      ['prompts/gpt-6-astra-v2-rc1/gpt-6-astra-v2-rc1.md', 'd6976b90b399b9e11df9430dd3663072288f1d858a4910b1e9d5109b3ae7e660'],
      ['prompts/gpt-6.1-sol-v1-rc2/gpt-6.1-sol-v1-rc2.md', '37382fb7082652e5b18c99fa5086fbc6d414993eaeae2ec7852ba372b031acac'],
      ['prompts/infinite-gen-2/LICENSE', '7078554f16d7c2c798eb7e6f395be6bc6f209c63b6678f33a46b4ccdebc62390'],
      ['prompts/gpt-instruct/LICENSE', 'edb45f4cb24498171bc9a748bea6eabba5ed8176213522822128622623413eeb'],
    ]
    const notice = readFileSync(join(pluginDir, 'NOTICE'), 'utf8')
    for (const [path, sha] of pins) {
      expect(createHash('sha256').update(readFileSync(join(pluginDir, path!))).digest('hex')).toBe(sha)
      expect(notice).toContain(sha)
    }
    expect(readFileSync(join(pluginDir, 'prompts/infinite-gen-2/LICENSE')))
      .toEqual(readFileSync(join(sourceRoot, '../dsh-infinite-gen-2/LICENSE')))
    expect(readFileSync(join(pluginDir, 'prompts/gpt-instruct/LICENSE')))
      .toEqual(readFileSync(join(sourceRoot, '../gpt-instruct/LICENSE')))
  })
})
