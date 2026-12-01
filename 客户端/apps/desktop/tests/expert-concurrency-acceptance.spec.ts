/** Real dsh/profile acceptance with only the external relay scripted. */
import { glob, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-tool-jobs'
import { execa } from 'execa'
import { expect, it, onTestFinished } from 'vitest'
import { stageDesktopExpertBundle } from '../scripts/stage-expert-bundle.ts'

const notice = '[Automated safety check interrupted this reply — please rephrase slightly and retry.]'
const model = 'batch-review-fixture'
const effort = 'high'
const profileRoute = { model: 'batch-profile-fixture', effort: 'xhigh' }
const executionFor = (index: number) => index === 1 ? profileRoute : { model, effort }
const prompt = 'Ask four independent read-only experts to inspect their sample cards and report every outcome.'
const cliDeadline = 180_000
const testDeadline = cliDeadline + 30_000
const cards = ['blue', 'green', 'red', 'gold'] as const
const tasks = cards.map((colour, index) => ({
  expert: index === 0 ? 'generalist' : `batch-reader-${index + 1}`,
  task: `Read sample-${index + 1}.txt and report its ${colour} card.`,
  readOnly: true,
}))
const answers = cards.map((colour, index) => index === 2 ? notice
  : `BEGIN-ANSWER-${index + 1}\nThe sample card is ${colour}.\n${'完整证据：保留原始多行答案，不替换成完成摘要。\n'.repeat(24)}END-ANSWER-${index + 1}`)

type Mode = 'native' | 'ptc'
interface Scenario { mode: Mode; background?: boolean; maxResultBytes?: number }
interface WireMessage {
  role: string
  content: string | readonly { type: string; text?: string }[] | null
  tool_call_id?: string
}
interface WireRequest {
  model: string
  stream: boolean
  reasoning_effort?: string
  messages: WireMessage[]
  tools: { function: { name: string; parameters: { properties?: Record<string, unknown> } } }[]
}
interface SessionLog { header: SessionHeader; events: SessionEvent[] }
interface ExecutionField { value: string | null; source: string }
interface BatchResult {
  results: { expert: string; ok: boolean; answer?: string; error?: string;
    execution: { provider: ExecutionField; model: ExecutionField; reasoningEffort: ExecutionField; toolMode: ExecutionField } }[]
  delivery: { bytes: number; maxBytes: number; truncated: boolean; spill?: { locator: string; bytes: number; retrievalHint: string } }
}

function resultJson(content: string) {
  return content.replace(/\nFile sandbox enforcement is partial on this host\.$/u, '')
    .replace(/\n\[status: [^\n]*\]$/u, '')
}

function text(message: Pick<WireMessage, 'content'>) {
  return typeof message.content === 'string' ? message.content : (message.content ?? []).map(block => block.text ?? '').join('')
}
function call(id: string, name: string, args: object) {
  return { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }
}
function presentedCall(mode: Mode, id: string, name: string, args: object) {
  return mode === 'native' ? call(id, name, args)
    : call(id, 'run_code', { description: `Run ${name}`, code: `return await tools.${name}(${JSON.stringify(args)})` })
}
function childMode(scenario: Scenario, index: number): Mode {
  return index === 3 ? 'native' : scenario.mode
}
function parentReply(scenario: Scenario, previous: WireMessage | undefined) {
  if (previous === undefined) return presentedCall(scenario.mode, 'load-skill', 'skill', { name: 'expert-orchestration' })
  if (previous.tool_call_id === 'load-skill') {
    return presentedCall(scenario.mode, 'delegate-batch', 'summon_experts', {
      experts: tasks, ...(scenario.background === undefined ? {} : { background: scenario.background }),
    })
  }
  if (previous.tool_call_id === 'delegate-batch') {
    const receipt = /(?:"jobId"\s*:\s*"|专家任务 )([\w-]+)/u.exec(text(previous))
    if (receipt) return presentedCall(scenario.mode, 'collect-batch', 'job_output', { job_id: receipt[1], wait: true, timeout_ms: 60000 })
  }
  if (scenario.maxResultBytes !== undefined && previous.tool_call_id === 'collect-batch') {
    const result = JSON.parse(resultJson(text(previous)))
    const batch = typeof result.text === 'string' ? JSON.parse(result.text) : result
    const locator = batch.delivery?.spill?.locator
    if (typeof locator === 'string') return presentedCall(scenario.mode, 'read-full-batch', 'read', { file_path: locator, offset: 1, limit: 200 })
  }
  return { content: text(previous) }
}

async function localRelay(scenario: Scenario) {
  const parent: WireRequest[] = []
  const children = tasks.map(() => [] as WireRequest[])
  const active = new Set<number>()
  const arrivals: number[] = []
  const departures: number[] = []
  const failures: string[] = []
  let release!: () => void
  const gate = new Promise<void>(done => { release = done })
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [
          { id: model, context_window: 262144, max_output: 8192, supports_thinking: true, reasoning_efforts: ['high'] },
          { id: profileRoute.model, context_window: 262144, max_output: 8192, supports_thinking: true, reasoning_efforts: ['xhigh'] },
        ] }))
        return
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return }
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) body += chunk
      const request: WireRequest = JSON.parse(body)
      const index = tasks.findIndex(task => request.messages.some(message => message.role === 'user' && text(message).startsWith(task.task)))
      const previous = request.messages.findLast(message => message.role === 'tool')
      let delta: object
      if (index === -1) {
        parent.push(request)
        delta = parentReply(scenario, previous)
      } else {
        children[index]!.push(request)
        if (children[index]!.length === 1) {
          arrivals.push(index)
          active.add(index)
          if (active.size === 4) release()
          // This timeout only diagnoses a missing participant. No answer is released before all four arrive.
          await Promise.race([gate, new Promise<never>((_, reject) => {
            const timer = setTimeout(() => reject(new Error(`four-reader gate timed out: ${arrivals.join(',')}`)), 45_000)
            gate.then(() => clearTimeout(timer))
            timer.unref()
          })])
          departures.push(active.size)
          delta = presentedCall(childMode(scenario, index), `read-card-${index + 1}`, 'read', { file_path: `sample-${index + 1}.txt` })
        } else if (children[index]!.length === 2) {
          delta = { content: answers[index] }
        } else {
          throw new Error(`unexpected additional child ${index + 1} request`)
        }
      }
      const chunk = (value: object, finish_reason: string | null) => 'data: ' + JSON.stringify({
        id: 'fixture', object: 'chat.completion.chunk', created: 1, model: request.model,
        choices: [{ index: 0, delta: value, finish_reason }],
      }) + '\n\n'
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(chunk({ role: 'assistant' }, null)
        + chunk(delta, null) + chunk({}, 'tool_calls' in delta ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n')
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      failures.push(detail)
      res.destroy(new Error(detail))
    }
  })
  await new Promise<void>((done, reject) => { server.once('error', reject).listen(0, '127.0.0.1', done) })
  onTestFinished(() => {
    release()
    return new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()) })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing relay port')
  return { url: `http://127.0.0.1:${address.port}`, parent, children, arrivals, departures, failures }
}

async function stageProfile(home: string, scenario: Scenario, relayUrl: string) {
  const profile = join(home, 'profiles', 'headless')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'dsh-profile-headless', private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', 'bailan-expert-orchestrator'] } },
  }))
  const modules = join(profile, 'node_modules')
  const runtime = process.env.DSH_EXPERT_TEST_RUNTIME && resolve(process.env.DSH_EXPERT_TEST_RUNTIME)
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  if (runtime) {
    await symlink(join(runtime, 'node_modules'), modules, linkType)
  } else {
    const packages = join(modules, '@deepseek-ai')
    await mkdir(packages, { recursive: true })
    for (const [name, path] of [['dsh', '../../cli'], ['dsh-tools', '../../../packages/core/tools']] as const) {
      await symlink(fileURLToPath(new URL(path, import.meta.url)), join(packages, name), linkType)
    }
    await symlink(dirname(createRequire(import.meta.url).resolve('js-yaml/package.json')), join(modules, 'js-yaml'), linkType)
    stageDesktopExpertBundle(profile)
  }
  const fixture = join(profile, 'select-preset.mjs')
  await writeFile(fixture, `export const inject = ['agentPresets', 'agents']
export function apply(ctx) {
  ctx.provide('relayLicense', { getCredentials: async () => ({ token: 'fixture', cardKey: 'fixture', deviceId: 'fixture' }) })
  ctx.on('agent/created', async ({ agent }) => {
    if (!agent.session.header.parentSession) await ctx.agentPresets.select(agent, 'expert-orchestrator')
  }, { prepend: true })
}
`)
  await writeFile(join(profile, 'cordis.patch.yml'), `- id: llm-deepseek
  disabled: true
- id: session-title-llm
  disabled: true
- id: session-persistence-jsonl
  config: { root: ${JSON.stringify(join(home, 'sessions'))}, compression: none }
- id: tools
  config: { mode: ${scenario.mode} }
- id: spill-local
  config: { root: ${JSON.stringify(join(home, 'spill'))}, cleanupPeriodDays: 0 }
${scenario.maxResultBytes === undefined ? '' : `- id: dsh-expert-orchestrator\n  config: { expertTools: { maxResultBytes: ${scenario.maxResultBytes} } }\n`}- id: agent-default-model
  config: { provider: relay, model: ${model}, reasoningEffort: ${effort} }
- insert:
    - id: subagent-model-selection-settings
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
    - id: agent-preset-registry
      name: '@deepseek-ai/dsh-agent-preset-registry'
      config: { default: expert-orchestrator }
    - id: select-preset
      name: '${pathToFileURL(fixture).href}'
    - id: llm-relay
      name: '@deepseek-ai/dsh-llm-relay'
      config: { relayURL: '${relayUrl}', modelsPollMs: 0 }
`)
  await writeFile(join(home, 'expert-profiles.json'), JSON.stringify({ experts: {
    [tasks[1]!.expert]: { model: profileRoute.model, effort: profileRoute.effort },
  } }))
  const experts = join(home, 'experts')
  await mkdir(experts)
  await Promise.all(tasks.slice(1, 3).map(task => writeFile(join(experts, task.expert + '.md'),
    `---\nname: ${task.expert}\ntitle: Sample card reader\n---\nRead the assigned sample only. Return the complete evidence. Do not delegate.\n`)))
  const imported = join(home, '..', '.claude', 'agents')
  await mkdir(imported, { recursive: true })
  await writeFile(join(imported, tasks[3]!.expert + '.md'),
    `---\nname: ${tasks[3]!.expert}\ndescription: Read one sample card.\ntools: [Read]\n---\nRead the assigned sample card. Do not delegate.\n`)
  return runtime
}

async function readSessions(home: string) {
  const logs: SessionLog[] = []
  const sessions = join(home, 'sessions')
  for await (const file of glob('**/*.jsonl', { cwd: sessions })) {
    const [header, ...events] = (await readFile(join(sessions, file), 'utf8')).trim().split('\n')
    logs.push({ header: JSON.parse(header!) as SessionHeader, events: events.map(line => JSON.parse(line) as SessionEvent) })
  }
  expect(logs.map(log => log.header.delegationDepth).sort()).toEqual([0, 1, 1, 1, 1])
  const parent = logs.find(log => log.header.delegationDepth === 0)!
  const children = tasks.map(task => logs.find(log => log.header.parentSession === parent.header.id
    && log.events.some(event => event.type === 'user/message' && text(event.data).startsWith(task.task)))!)
  expect(children.every(Boolean)).toBe(true)
  return { parent, children }
}

async function launch(scenario: Scenario) {
  const relay = await localRelay(scenario)
  const root = await mkdtemp(join(tmpdir(), 'expert-concurrency-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 3 }), 60_000)
  const cwd = join(root, 'workspace')
  const home = join(root, '.dsh')
  const temp = join(root, 'temp')
  await Promise.all([mkdir(cwd), mkdir(temp)])
  await Promise.all(cards.map((colour, index) => writeFile(join(cwd, `sample-${index + 1}.txt`), `Sample card ${index + 1}: ${colour}.\n`)))
  const runtime = await stageProfile(home, scenario, relay.url)
  const env: NodeJS.ProcessEnv = {}
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'SystemDrive', 'ProgramFiles', 'ProgramFiles(x86)', 'LANG']) {
    if (process.env[key] !== undefined) env[key] = process.env[key]
  }
  const cli = resolveExampleLaunch({
    srcBin: fileURLToPath(new URL('../../cli/src/bin.ts', import.meta.url)), sourceImport: 'tsx/esm',
    tsconfigPath: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)),
    ...(runtime && { mode: 'lib', libBin: join(runtime, 'node_modules/@deepseek-ai/dsh/lib/bin.js') }),
    configArgs: ['--profile', 'headless', prompt],
    env: { ...env, DSH_HOME: home, DSH_AGENTS_HOME: join(root, '.agents'), CLAUDE_CONFIG_DIR: join(root, '.claude'),
      HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData/Roaming'), LOCALAPPDATA: join(root, 'AppData/Local'),
      TEMP: temp, TMP: temp, TMPDIR: temp, DSH_TELEMETRY_DISABLED: '1', DSH_EXPERT_ORIGIN_CHAIN: '0' },
  })
  const run = await execa(cli.command, cli.args, { cwd, env: cli.env, extendEnv: false, input: '', reject: false, timeout: cliDeadline })
  const diagnostics = `Relay requests: ${relay.parent.length} parent, ${relay.children.map(child => child.length).join(',')} children\n`
    + `Gate arrivals: ${relay.arrivals.join(',')}; releases: ${relay.departures.join(',')}; errors: ${relay.failures.join(';')}\n`
    + `${run.shortMessage ?? ''}\n${run.stderr}\n${run.stdout.slice(-1024)}`
  expect(run.exitCode, diagnostics).toBe(0)
  expect(relay.failures, diagnostics).toEqual([])
  expect([...relay.arrivals].sort(), diagnostics).toEqual([0, 1, 2, 3])
  expect(relay.departures, 'all four initial requests were pending before the first response').toEqual([4, 4, 4, 4])
  expect(relay.children.map(child => child.length), diagnostics).toEqual([2, 2, 2, 2])
  const { parent, children } = await readSessions(home)
  for (const request of relay.parent) {
    expect(request.model).toBe(model)
    expect(request.reasoning_effort).toBe(effort)
  }
  for (const [index, child] of children.entries()) {
    expect(child.header.agentPreset).toMatch(/^expert-orchestrator-summon-/u)
    const request = relay.children[index]![0]!
    const route = executionFor(index)
    expect(request.model).toBe(route.model)
    expect(request.reasoning_effort).toBe(route.effort)
    expect(child.events.filter(event => event.type === 'request/header').map(event => event.data.header.config))
      .toEqual([{ provider: 'relay', model: route.model, reasoningEffort: route.effort, maxTokens: 8192 }])
    const names = request.tools.map(tool => tool.function.name)
    const recordedTools = child.events.filter(event => event.type === 'request/header')[0]!.data.header.tools
    expect(recordedTools).toBeDefined()
    expect(recordedTools!.map(tool => tool.name)).toEqual(names)
    const presentation = childMode(scenario, index)
    expect(names).toContain(presentation === 'native' ? 'read' : 'run_code')
    if (presentation === 'ptc') expect(names).toEqual(['run_code'])
    if (index === 3) expect(names).toEqual(['read'])
    for (const forbidden of ['summon_expert', 'summon_experts', 'subagent', 'subagent_fork']) expect(names).not.toContain(forbidden)
    const result = relay.children[index]![1]!.messages.findLast(message => message.role === 'tool')!
    expect(text(result)).toContain(`Sample card ${index + 1}: ${cards[index]}.`)
    expect(child.events.filter(event => event.type === 'assistant/message').at(-1)?.data.message.content)
      .toEqual([{ type: 'text', text: answers[index] }])
    expect(child.events.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind)).toEqual(['completed'])
    expect(await readFile(join(cwd, `sample-${index + 1}.txt`), 'utf8')).toBe(`Sample card ${index + 1}: ${cards[index]}.\n`)
  }
  const receipts = parent.events.filter(event => event.type === 'tool/result').map(event => event.data.message)
  const last = receipts.at(-1)!
  const batchReceipt = receipts.find(receipt => receipt.toolCallId === 'collect-batch')
    ?? receipts.find(receipt => receipt.toolCallId === 'delegate-batch')!
  const visible = text(parent.events.filter(event => event.type === 'assistant/message').at(-1)!.data.message)
  const wireResult = relay.parent.at(-1)!.messages.findLast(message => message.role === 'tool')!
  expect(text(wireResult)).toContain(text(last))
  expect(run.stdout.trimEnd().endsWith(visible)).toBe(true)
  // job_output's native text ends with a status line; PTC returns { text, job }.
  const renderedText = resultJson(text(batchReceipt))
  const rendered = JSON.parse(renderedText)
  const ptcObject = scenario.mode === 'ptc' && scenario.background === false
  const canonicalText = ptcObject ? JSON.stringify(rendered) : rendered.text ?? renderedText
  const bounded: BatchResult = JSON.parse(canonicalText)
  const maxBytes = scenario.maxResultBytes ?? 32768
  expect(bounded.delivery).toMatchObject({ maxBytes, truncated: scenario.maxResultBytes !== undefined })
  const canonicalBytes = Buffer.byteLength(canonicalText)
  expect(canonicalBytes).toBeLessThanOrEqual(maxBytes)
  expect(bounded.delivery.bytes).toBe(canonicalBytes)
  if (ptcObject) expect(Buffer.byteLength(renderedText), 'run_code formats a directly returned object').toBeGreaterThan(canonicalBytes)
  let batch = bounded
  if (scenario.maxResultBytes !== undefined) {
    const spill = bounded.delivery.spill!
    expect(spill).toMatchObject({ locator: expect.any(String), bytes: expect.any(Number), retrievalHint: expect.stringContaining('read') })
    const raw = await readFile(spill.locator, 'utf8')
    expect(Buffer.byteLength(raw)).toBe(spill.bytes)
    batch = JSON.parse(raw)
    expect(parent.events.filter(event => event.type === 'tool/call').at(-1)?.data).toMatchObject({ name: 'read',
      arguments: JSON.stringify({ file_path: spill.locator, offset: 1, limit: 200 }) })
    for (const index of [0, 1, 3]) expect(visible).toContain(JSON.stringify(answers[index]).slice(1, -1))
    expect(visible).toContain('已中断')
  }
  expect(batch.results).toHaveLength(4)
  expect(batch.results.map(result => result.expert)).toEqual(tasks.map(task => task.expert))
  expect(batch.results.map((result: { ok: boolean }) => result.ok)).toEqual([true, true, false, true])
  for (const index of [0, 1, 3]) {
    expect(batch.results[index]!.answer, `complete answer ${index + 1} survives sibling safety interruption`).toBe(answers[index])
  }
  for (const [index, result] of batch.results.entries()) {
    const request = relay.children[index]![0]!
    const config = children[index]!.events.filter(event => event.type === 'request/header')[0]!.data.header.config
    const actualMode = request.tools.length === 1 && request.tools[0]!.function.name === 'run_code' ? 'ptc' : 'native'
    expect(result.execution).toEqual({
      provider: { value: config.provider, source: 'request-header' },
      model: { value: request.model, source: 'request-header' },
      reasoningEffort: { value: request.reasoning_effort, source: 'request-header' },
      toolMode: { value: actualMode, source: 'request-header' },
    })
  }
  expect(batch.results[2]!.error).toContain('已中断')
  expect(last.isError).toBe(false)
  expect(visible).toBe(text(last))
  return { parent, children, relay, receipts, last, visible, batch }
}

it('overlaps four real read-only experts and retains successful answers alongside one safety interruption', async () => {
  const { parent } = await launch({ mode: 'native' })
  expect(parent.events.filter(event => event.type === 'job/registered')).toHaveLength(0)
}, testDeadline)

it('collects all four native background expert outcomes through the returned job id', async () => {
  const { parent } = await launch({ mode: 'native', background: true })
  const registered = parent.events.filter(event => event.type === 'job/registered').map(event => event.data)
  expect(registered).toMatchObject([{ kind: 'expert', owner: parent.header.id, toolCall: { callId: 'delegate-batch' } }])
  expect(parent.events.filter(event => event.type === 'tool/call').at(-1)?.data)
    .toMatchObject({ name: 'job_output', arguments: JSON.stringify({ job_id: registered[0]!.jobId, wait: true, timeout_ms: 60000 }) })
  expect(parent.events.filter(event => event.type === 'job/settled').map(event => event.data))
    .toMatchObject([{ jobId: registered[0]!.jobId, status: 'completed' }])
}, testDeadline)

it('uses default PTC background dispatch while a bundled expert sees only run_code and a Claude reader stays native', async () => {
  const { parent } = await launch({ mode: 'ptc' })
  const dispatched = parent.events.filter(event => event.type === 'tool/ptc-dispatch').map(event => event.data)
  expect(dispatched.map(dispatch => dispatch.name)).toEqual(['skill', 'summon_experts', 'job_output'])
  const registered = parent.events.filter(event => event.type === 'job/registered').map(event => event.data)
  expect(registered).toMatchObject([{ kind: 'expert', owner: parent.header.id,
    toolCall: { callId: dispatched[1]!.subCallId, rootCallId: 'delegate-batch' } }])
  expect(dispatched[2]!.arguments).toMatchObject({ job_id: registered[0]!.jobId })
  expect(parent.events.filter(event => event.type === 'job/settled').map(event => event.data))
    .toMatchObject([{ jobId: registered[0]!.jobId, status: 'completed' }])
}, testDeadline)

it('keeps explicit background false synchronous inside PTC without discarding a sibling answer', async () => {
  const { parent } = await launch({ mode: 'ptc', background: false })
  expect(parent.events.filter(event => event.type === 'tool/ptc-dispatch').map(event => event.data.name)).toEqual(['skill', 'summon_experts'])
  expect(parent.events.filter(event => event.type === 'job/registered')).toHaveLength(0)
}, testDeadline)

it('bounds a multibyte background batch to 4096 UTF-8 bytes and reads every complete spilled outcome', async () => {
  await launch({ mode: 'native', background: true, maxResultBytes: 4096 })
}, testDeadline)
