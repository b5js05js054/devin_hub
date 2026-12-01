/** Keyless desktop expert acceptance. DSH_EXPERT_TEST_RUNTIME selects a prepared Desktop dsh directory. */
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
const model = 'review-fixture'
const skill = { name: 'expert-orchestration' }
const task = { expert: 'generalist', task: 'Report the colour of the sample card.', readOnly: true }
const prompt = 'Ask one expert for the sample card report.'
const cliDeadline = 300_000
const testDeadline = cliDeadline + 30_000

interface WireMessage {
  role: string
  content: string | readonly { type: string; text?: string }[] | null
  tool_call_id?: string
}
interface WireRequest {
  model: string
  stream: boolean
  messages: WireMessage[]
  tools: { function: { name: string } }[]
}
function text(message: Pick<WireMessage, 'content'>) {
  return typeof message.content === 'string' ? message.content : (message.content ?? []).map(block => block.text ?? '').join('')
}
function toolCall(id: string, name: string, args: object) {
  return { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }
}

type Mode = 'native' | 'ptc'

function parentReply(mode: Mode, previous: WireMessage | undefined) {
  if (mode === 'native') {
    if (!previous) return toolCall('load-skill', 'skill', skill)
    if (previous.tool_call_id === 'load-skill') return toolCall('delegate', 'summon_expert', task)
  } else {
    if (!previous) return toolCall('load-skill', 'run_code', { description: 'Load the expert skill', code: `return await tools.skill(${JSON.stringify(skill)})` })
    if (previous.tool_call_id === 'load-skill') return toolCall('delegate', 'run_code', { description: 'Request the report', code: `return await tools.summon_expert(${JSON.stringify(task)})` })
    if (previous.tool_call_id === 'delegate') {
      const receipt = /"jobId"\s*:\s*"([\w-]+)"/u.exec(text(previous))
      if (receipt) return toolCall('collect', 'run_code', { description: 'Collect the report', code: `return await tools.job_output({job_id: ${JSON.stringify(receipt[1])}, wait: true, timeout_ms: 60000})` })
    }
  }
  return { content: text(previous) }
}

// Relay replies depend on the current session's own messages. It echoes the actual receipt in the final reply.
async function localRelay(expertReply: string, mode: Mode) {
  const parent: WireRequest[] = []
  const child: WireRequest[] = []
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: model, context_window: 262144, max_output: 4096 }] }))
        return
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return }
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) body += chunk
      const request: WireRequest = JSON.parse(body)
      const isChild = request.messages.some(message => message.role === 'user' && (
        text(message).startsWith(task.task) || text(message).includes('【断点续跑】上一次执行中断')
      ))
      const calls = isChild ? child : parent
      calls.push(request)
      const result = request.messages.findLast(message => message.role === 'tool')
      const delta = isChild ? { content: expertReply } : parentReply(mode, result)
      const chunk = (delta: object, finish_reason: string | null) => 'data: ' + JSON.stringify({
        id: 'fixture', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason }],
      }) + '\n\n'
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(chunk({ role: 'assistant' }, null)
        + chunk(delta, null) + chunk({}, 'tool_calls' in delta ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n')
    } catch (error) { res.destroy(error instanceof Error ? error : new Error('invalid fixture request')) }
  })
  await new Promise<void>((done, reject) => { server.once('error', reject).listen(0, '127.0.0.1', done) })
  onTestFinished(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()) }))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing relay port')
  return { url: 'http://127.0.0.1:' + address.port, parent, child }
}

async function stageProfile(home: string, mode: Mode, relayUrl: string, failBeforeHeader: boolean) {
  const profile = join(home, 'profiles', 'headless')
  await mkdir(profile, { recursive: true })
  const bundle = 'bailan-expert-orchestrator'
  await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'dsh-profile-headless', private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', bundle] } },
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
  let failOnce = ${failBeforeHeader}
  ctx.on('agent/request', ({ agent }, next) => {
    if (failOnce && agent.session.header.parentSession) {
      failOnce = false
      throw new Error('Fixture interruption before the first child request header')
    }
    return next()
  })
}
`)
  await writeFile(join(profile, 'cordis.patch.yml'), `- id: llm-deepseek
  disabled: true
- id: session-title-llm
  disabled: true
- id: session-persistence-jsonl
  config: { root: ${JSON.stringify(join(home, 'sessions'))}, compression: none }
- id: tools
  config: { mode: ${mode} }
- id: agent-default-model
  config: { provider: relay, model: ${model} }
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
  return runtime
}

async function readSessions(home: string) {
  const sessions = join(home, 'sessions')
  const logs = []
  for await (const file of glob('**/*.jsonl', { cwd: sessions })) {
    const [header, ...events] = (await readFile(join(sessions, file), 'utf8')).trim().split('\n')
    logs.push({ header: JSON.parse(header!) as SessionHeader, events: events.map(line => JSON.parse(line) as SessionEvent) })
  }
  expect(logs.map(log => log.header.delegationDepth).sort()).toEqual([0, 1])
  const parent = logs.find(log => log.header.delegationDepth === 0)!
  const child = logs.find(log => log.header.parentSession === parent.header.id)!
  return { parent, child }
}

async function launch(expertReply: string, mode: Mode = 'native', failBeforeHeader = false) {
  const relay = await localRelay(expertReply, mode)
  const root = await mkdtemp(join(tmpdir(), 'expert-interruption-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 3 }), 60_000)
  const cwd = join(root, 'workspace')
  const home = join(root, '.dsh')
  const temp = join(root, 'temp')
  await Promise.all([mkdir(cwd), mkdir(temp)])
  const runtime = await stageProfile(home, mode, relay.url, failBeforeHeader)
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
      TEMP: temp, TMP: temp, TMPDIR: temp, DSH_TELEMETRY_DISABLED: '1' },
  })
  const run = await execa(cli.command, cli.args, { cwd, env: cli.env, extendEnv: false, input: '', reject: false, timeout: cliDeadline })
  const diagnostics = `Relay requests: ${relay.parent.length} parent, ${relay.child.length} child\n${run.shortMessage ?? ''}\n${run.stderr}\n${run.stdout.slice(-512)}`
  expect(run.exitCode, diagnostics).toBe(0)
  expect(relay.parent.length, diagnostics).toBe(mode === 'ptc' ? 4 : 3)
  const { parent, child } = await readSessions(home)
  expect(child.events.filter(e => e.type === 'tool/call')).toHaveLength(0)
  expect(child.events.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind)).toEqual(failBeforeHeader ? ['error', 'completed'] : ['completed'])
  if (failBeforeHeader) {
    expect(child.events.findIndex(e => e.type === 'request/header')).toBeGreaterThan(child.events.findIndex(e => e.type === 'turn/end'))
  }
  const replies = child.events.filter(e => e.type === 'assistant/message').map(e => text(e.data.message))
  if (failBeforeHeader) expect(replies.at(-1)).toBe(expertReply)
  else expect(replies).toEqual([expertReply])
  expect(relay.child).toHaveLength(1)
  expect([...relay.parent, ...relay.child].every(request => request.model === model && request.stream)).toBe(true)
  const receipts = parent.events.filter(e => e.type === 'tool/result').map(e => e.data.message)
  const calls = parent.events.filter(e => e.type === 'tool/call').map(e => e.data)
  expect(receipts.map(receipt => receipt.toolCallId)).toEqual(calls.map(call => call.callId))
  for (const [index, call] of calls.entries()) {
    expect(relay.parent[index]!.tools.map(tool => tool.function.name)).toContain(call.name)
  }
  const skillRoot = join(home, '.agent-presets', 'expert-orchestrator', 'skills', 'expert-orchestration')
  const markdown = await readFile(join(skillRoot, 'SKILL.md'), 'utf8')
  const skillBody = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim()
  const sentSkill = relay.parent[1]!.messages.find(m => m.role === 'tool' && m.tool_call_id === 'load-skill')!
  const wireBody = mode === 'native' ? skillBody : JSON.stringify(skillBody).slice(1, -1)
  expect(text(sentSkill).includes(wireBody), 'The complete deployed instructions reached the next parent request').toBe(true)
  expect(receipts[0]).toMatchObject({ role: 'tool', toolCallId: 'load-skill', isError: false })
  const last = parent.events.filter(e => e.type === 'assistant/message').at(-1)!
  const visible = text(last.data.message)
  expect(run.stdout.trimEnd().endsWith(visible)).toBe(true)
  const wireResults = relay.parent.at(-1)!.messages.filter(m => m.role === 'tool')
  const lastReceipt = receipts.at(-1)!
  expect(wireResults.at(-1)?.tool_call_id).toBe(lastReceipt.toolCallId)
  expect(text(wireResults.at(-1)!)).toContain(text(lastReceipt))
  return { parent, child, calls, receipts, receipt: lastReceipt, visible, skillRoot }
}

async function directSummon(expertReply: string) {
  const { parent, calls, receipts, receipt, visible, skillRoot } = await launch(expertReply)
  expect(calls.map(call => [call.callId, call.name, JSON.parse(call.arguments)])).toEqual([
    ['load-skill', 'skill', skill], ['delegate', 'summon_expert', task],
  ])
  expect(text(receipts[0]!)).toContain(skillRoot)
  expect(parent.events.filter(e => e.type === 'job/registered' || e.type === 'job/settled')).toHaveLength(0)
  expect(parent.events.filter(e => e.type === 'user/message' && e.data.source.kind === 'tool-jobs')).toHaveLength(0)
  return { receipt, visible }
}

it('delivers a structured tool error when the relay ends the expert reply with only its safety notice', async () => {
  const { receipt, visible } = await directSummon(notice)
  expect(receipt.isError, text(receipt)).toBe(true)
  expect(text(receipt)).toContain('已中断')
  expect(visible).toContain('已中断')
}, testDeadline)

it('preserves a text-only expert report that quotes the relay notice', async () => {
  const report = `The sample card is blue. Its printed example reads ${notice}`
  const { receipt, visible } = await directSummon(report)
  expect(receipt.isError).toBe(false)
  const result = JSON.parse(text(receipt))
  expect(result.answer).toBe(report)
  expect(result.execution).toEqual({
    provider: { value: 'relay', source: 'request-header' },
    model: { value: model, source: 'request-header' },
    reasoningEffort: { value: null, source: 'unknown' },
    toolMode: { value: 'native', source: 'request-header' },
  })
  expect(result.delivery).toMatchObject({ maxBytes: 32768, truncated: false })
  expect(JSON.parse(visible)).toEqual(result)
}, testDeadline)

it('delivers the cold-resumed child request header after an error before the first request', async () => {
  const report = 'The recovered report is blue.'
  const { child, receipt, visible } = await launch(report, 'native', true)
  const headers = child.events.filter(event => event.type === 'request/header')
  expect(headers).toHaveLength(1)
  const { config, tools } = headers[0]!.data.header
  expect(tools?.map(tool => tool.name)).toContain('read')
  expect(receipt.isError).toBe(false)
  const result = JSON.parse(text(receipt))
  expect(result.answer).toContain(report)
  expect(result.answer).toContain('【断点续跑】')
  expect(result.execution).toEqual({
    provider: { value: config.provider, source: 'request-header' }, model: { value: config.model, source: 'request-header' },
    reasoningEffort: { value: null, source: 'unknown' }, toolMode: { value: 'native', source: 'request-header' },
  })
  expect(JSON.parse(visible)).toEqual(result)
}, testDeadline)

it('returns the failed background job and interruption reason for a nested expert summon', async () => {
  const { parent, receipt, visible } = await launch(notice, 'ptc')
  const dispatched = parent.events.filter(e => e.type === 'tool/ptc-dispatch').map(e => e.data)
  expect(dispatched.map(dispatch => [dispatch.rootCallId, dispatch.name])).toEqual([
    ['load-skill', 'skill'], ['delegate', 'summon_expert'], ['collect', 'job_output'],
  ])
  expect(dispatched[0]!.arguments).toEqual(skill)
  expect(dispatched[1]!.arguments).toEqual(task)
  const registered = parent.events.filter(e => e.type === 'job/registered').map(e => e.data)
  expect(registered).toMatchObject([{
    kind: 'expert', owner: parent.header.id, toolCall: { callId: dispatched[1]!.subCallId, rootCallId: 'delegate' },
  }])
  const id = registered[0]!.jobId
  expect(dispatched[2]!.arguments).toMatchObject({ job_id: id })
  const settled = parent.events.filter(e => e.type === 'job/settled').map(e => e.data)
  expect(settled).toMatchObject([{
    jobId: id, owner: parent.header.id, status: 'failed', detail: expect.stringContaining('已中断'),
  }])
  expect(text(dispatched[2]!)).toContain('[status: failed')
  expect(text(receipt)).toContain('已中断')
  expect(visible).toContain('已中断')
}, testDeadline)
