/** Exercise the shipped desktop expert preset through the Web host, a local model and Chromium. */
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { LlmAdapter, ToolCallId, type GenerateOptions, type RequestMessage, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-plan-mode'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-tools'
import { launchWebScaffold, readPersistedEvents, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspaceZh, ZH_BROWSER_LOCALE } from './support.ts'

const BUNDLE = 'bailan-expert-orchestrator'
const PRESET = 'expert-orchestrator'
const PROVIDER = 'expert-confirmation-fixture'
const SKILL = ToolCallId('load-protocol')
const ASK = ToolCallId('ask-for-direction')
const PROMPT = '给我一个页面改版方向，先确认，再分派设计和实现。'
const PROPOSAL = '建议先梳理页面信息层级，再实现交互。这个方向你觉得可以吗？没问题的话我就把设计细化和实现分别派给设计师和工程师。'

type Mode = 'native' | 'ptc'

function messageText(message: Pick<RequestMessage, 'content'>) {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** run_code appends the runtime's sandbox notice after the returned JSON on some hosts. */
function returnedJson(text: string): unknown {
  return JSON.parse(text.replace(/\nFile sandbox enforcement is partial on this host\.$/u, ''))
}

function* textBlock(text: string): Generator<StreamChunk> {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
}

/** Copy the executable example verbatim from the instructions present in this request. */
function example(instructions: string, mode: Mode, tool: 'skill' | 'ask_user_question') {
  const prefix = mode === 'native' ? tool : `return await tools.${tool}`
  const code = instructions.split('`').find((part, index) => index % 2 === 1
    && part.trim().startsWith(`${prefix}({`) && part.trim().endsWith(')'))?.trim()
  if (code === undefined) return undefined
  const args = code.slice(prefix.length + 1, -1)
  JSON.parse(args) // Only a single call with literal JSON arguments is eligible for replay.
  return mode === 'native' ? { name: tool, args } : {
    name: 'run_code', args: JSON.stringify({ description: `Run the published ${tool} example`, code }),
  }
}

/** Load the real skill, replay its applicable example and echo the actual return value. */
class ExampleModel extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  override async listModels(provider: string) { return [{ provider, id: 'example', name: 'Local example' }] }

  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(request)
    const tool = request.messages.findLast(message => message.role === 'tool')
    if (tool?.toolCallId === ASK) {
      yield* textBlock(messageText(tool))
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    const mode = request.tools?.some(schema => schema.name === 'run_code') ? 'ptc' : 'native'
    const persona = request.messages.filter(message => message.role === 'system').map(messageText).join('\n')
    let instructions = persona
    if (tool !== undefined) {
      if (tool.toolCallId !== SKILL || tool.isError) throw new Error(`Cannot load expert protocol: ${messageText(tool)}`)
      const value = messageText(tool)
      instructions = mode === 'native' ? value : (returnedJson(value) as { content: string }).content
      yield* textBlock(PROPOSAL)
    }
    const call = example(instructions, mode, tool === undefined ? 'skill' : 'ask_user_question')
    if (call === undefined) {
      if (tool === undefined) throw new Error('The root persona has no executable skill example')
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (!request.tools?.some(schema => schema.name === call.name)) throw new Error(`Undeclared tool: ${call.name}`)
    const id = tool === undefined ? SKILL : ASK
    const index = tool === undefined ? 0 : 1
    yield { type: 'block-start', index, blockType: 'tool-call' }
    yield { type: 'tool-call-delta', index, id, name: call.name, argumentsDelta: call.args }
    yield { type: 'block-end', index, block: { type: 'tool-call', id, name: call.name, arguments: call.args } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

async function launch(mode: Mode) {
  const root = await mkdtemp(join(tmpdir(), 'expert-confirmation-web-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const dir = join(root, BUNDLE)
  const source = process.env.DSH_EXPERT_PLAN_TEST_BUNDLE
    ?? fileURLToPath(new URL('../../desktop/bundled-plugins/bailan-expert-orchestrator', import.meta.url))
  await cp(source, dir, { recursive: true })
  // Resolve the vendored package's dependencies as in the Desktop installation.
  const require = createRequire(new URL('../../cli/package.json', import.meta.url))
  const modules = join(root, 'node_modules')
  await mkdir(join(modules, '@deepseek-ai'), { recursive: true })
  const link = process.platform === 'win32' ? 'junction' : 'dir'
  for (const dep of ['@deepseek-ai/dsh-tools', 'js-yaml']) {
    await symlink(dirname(require.resolve(`${dep}/package.json`)), join(modules, dep), link)
  }
  const overlay = join(root, 'offline.json')
  await writeFile(overlay, JSON.stringify([
    { id: 'llm-relay', disabled: true },
    { id: 'relay-account', config: { apiOrigin: '' } },
    { id: 'media-controller', config: { relayURL: 'http://127.0.0.1:1' } },
  ]))
  const host = await launchWebScaffold({
    toolsMode: mode, profile: { packages: [{ dir, enabled: true }] }, extraOverlayPath: overlay,
    agentPresets: { default: PRESET },
  })
  onTestFinished(() => host.close())
  const model = new ExampleModel()
  host.ctx.effect(() => host.ctx.llm.registerAdapter([PROVIDER], model))
  await host.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: 'example' })
  return { host, model }
}

it.skipIf(webSnapshotMode() === 'record').each([
  ['native', '同意执行'], ['native', '调整方案'],
  ['ptc', '同意执行'], ['ptc', '调整方案'], ['native', '取消'],
] as const)('%s returns the submitted %s from a pending ordinary expert plan', async (mode, choice) => {
  const { host, model } = await launch(mode)
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 1000 } })
  await page.goto(host.authenticatedUrl)
  await connectFreshWorkspaceZh(page, host.workspaceCwd)
  await page.getByRole('button', { name: '白岚专家提供', exact: true }).waitFor()
  const [agent] = host.ctx.agents.list()
  if (!agent) throw new Error('Workspace has no root Session')
  expect(agent.session.header.parentSession).toBeUndefined()
  expect(host.ctx.agentPresets.composedPreset(agent.ctx)).toBe(PRESET)
  expect(host.ctx.sessionProjections.stateOf(agent.session, 'plan')).toMatchObject({ active: false })
  expect(host.ctx.agents.roots()).toContain(agent)
  const events: SessionEvent[] = []
  host.ctx.on('session/event', (session, event) => {
    if (session.id === agent.id) events.push(event)
  }, { global: true })
  const input = page.locator('[data-composer-input][contenteditable="true"]')
  await input.fill(PROMPT)
  await input.press('Enter')
  const proposal = page.getByText(PROPOSAL, { exact: true })
  // Each PTC call starts a sandboxed Node process. A cold Windows launch can take over 30 seconds.
  const toolWait = mode === 'ptc' ? 120_000 : 30_000
  await expect.poll(async () => await proposal.isVisible() || events.some(e => e.type === 'turn/end' && e.data.reason.kind === 'error'), { timeout: toolWait }).toBe(true)
  if (!await proposal.isVisible()) {
    const cause = events.flatMap(e => e.type === 'turn/end' ? [JSON.stringify(e.data.reason)]
      : e.type === 'tool/result' ? [messageText(e.data.message).slice(0, 260)] : [])
    throw new Error(`Proposal missing after ${model.requests.length} model requests: ${cause.join('\n')}`)
  }
  const card = page.locator('[data-question-key]')
  await expect.poll(async () => await card.isVisible() || events.some(e => e.type === 'turn/end'), { timeout: toolWait }).toBe(true)
  expect(await card.isVisible(), 'Proposal reached the browser without a pending question').toBe(true)
  const radios = card.getByRole('radiogroup').getByRole('radio')
  expect(await radios.evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')))).toEqual(['同意执行', '调整方案'])
  const submit = card.getByRole('button', { name: '提交', exact: true })
  expect(await submit.isDisabled()).toBe(true)
  for (const radio of await radios.all()) {
    expect(await radio.isVisible()).toBe(true)
    expect(await radio.isEnabled()).toBe(true)
    expect(await radio.getAttribute('aria-checked')).toBe('false')
  }
  if (choice !== '取消') {
    const picked = card.getByRole('radio', { name: choice, exact: true })
    await picked.click()
    expect(await picked.getAttribute('aria-checked')).toBe('true')
  }
  const nativeCalls = events.filter(e => e.type === 'tool/call').map(e => e.data)
  const nestedCalls = events.filter(e => e.type === 'tool/ptc-dispatch-start').map(e => e.data)
  expect(nativeCalls.map(call => call.name)).toEqual(mode === 'native' ? ['skill', 'ask_user_question'] : ['run_code', 'run_code'])
  expect(nestedCalls.map(call => call.name)).toEqual(mode === 'native' ? [] : ['skill', 'ask_user_question'])
  const askArgs = mode === 'native' ? JSON.parse(nativeCalls[1]!.arguments) : nestedCalls[1]!.arguments
  expect(askArgs).toMatchObject({ questions: [{ id: 'expert-plan-confirmation', multi_select: false }] })
  expect(events.filter(e => e.type === 'tool/result').map(e => e.data.message.toolCallId)).toEqual([SKILL])
  expect(events.some(e => e.type === 'subagent/catalog' || e.type === 'job/registered' || e.type === 'turn/end')).toBe(false)
  expect(host.ctx.agents.list().map(live => live.id)).toEqual([agent.id])
  expect(await readdir(join(host.workspaceCwd, 'workspace'))).toEqual([])
  expect(model.requests.map(request => request.sessionId)).toEqual([agent.id, agent.id])
  const settled = host.whenTurnSettled(toolWait)
  if (choice === '取消') await card.getByRole('button', { name: '放弃整组问题' }).click()
  else await submit.click()
  expect(await settled).toBe(agent.id)
  const saved = await readPersistedEvents(host, agent.id)
  const receipts = saved.filter(e => e.type === 'tool/result').map(e => e.data.message)
  expect(receipts.map(receipt => receipt.toolCallId)).toEqual([SKILL, ASK])
  const result = receipts[1]
  if (!result) throw new Error('Missing persisted question result')
  expect(result.isError).toBe(choice === '取消')
  expect(saved.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind)).toEqual(['completed'])
  if (choice !== '同意执行') {
    expect(saved.filter(e => e.type === 'tool/call')).toHaveLength(2)
    expect(saved.filter(e => e.type === 'tool/ptc-dispatch-start')).toHaveLength(mode === 'native' ? 0 : 2)
    expect(saved.some(e => e.type === 'subagent/catalog' || e.type === 'job/registered')).toBe(false)
    expect(await readdir(join(host.workspaceCwd, 'workspace'))).toEqual([])
  }
  expect(model.requests.map(request => request.sessionId)).toEqual([agent.id, agent.id, agent.id])
  const returned = model.requests.at(-1)?.messages.findLast(message => message.role === 'tool')
  if (!returned) throw new Error('The next model request has no tool result')
  expect(returned.toolCallId).toBe(ASK)
  expect(messageText(returned)).toBe(messageText(result))
  if (choice === '取消') expect(messageText(returned)).toMatch(/cancelled/iu)
  else expect(returnedJson(messageText(returned))).toEqual({ answers: [{ id: 'expert-plan-confirmation', selected: [choice] }] })
  await card.waitFor({ state: 'detached' })
}, 300_000)
