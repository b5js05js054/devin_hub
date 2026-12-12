/** REAL Loader and Agent executor with only the Windows hardware process substituted. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import ComputerUse from '@deepseek-ai/dsh-computer-use'
import Llm, { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Questions from '@deepseek-ai/dsh-user-questions'
import { expect, it, onTestFinished } from 'vitest'
import * as Windows from '../src/index.ts'

async function fixture(choice: 'Allow for this task' | 'Deny', target = true) {
  const root = await mkdtemp(join(tmpdir(), 'cua-windows-loader-'))
  const ctx = new Context()
  const helper = fileURLToPath(new URL('./fixtures/helper.mjs', import.meta.url))
  const audit = join(root, 'audit.jsonl')
  class Hardware extends Subprocess {
    override spawn(spec: Parameters<Subprocess['spawn']>[0]) {
      return super.spawn(spec.argv[0] === helper ? { ...spec, argv: [process.execPath, helper, ...spec.argv.slice(1)],
        env: { ...spec.env, CUA_FIXTURE_LOG: audit } } : spec)
    }
  }
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const modules = { llm: Llm, sessions: SessionStore, projections: Projections, prompt: SystemPrompt, tools: Tools,
    agents: AgentRegistry, loop: AgentLoop, attachments: Attachments, computer: ComputerUse, subprocess: Hardware,
    questions: Questions, cua: Windows }
  const config: Record<string, object> = { loop: { agents: [] }, attachments: { dshHome: root },
    cua: { helperPath: helper, ...target ? { screenshotTarget: { width: 2048, height: 2048, maxImageBytes: 2097152 } } : {} } }
  const path = join(root, 'cordis.yml')
  await writeFile(path, Object.keys(modules).flatMap(key => [`- id: '${key}'`, `  name: 'cordis:${key}'`,
    ...config[key] === undefined ? [] : [`  config: ${JSON.stringify(config[key])}`]]).join('\n') + '\n')
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, modules, { include: Include })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  let questions = 0
  ctx.on('user-questions/request', async () => { questions++; return { answers: [{ id: 'cua-app-access', selected: [choice] }] } })
  const handle = await ctx.agents.create({ sessionId: SessionId('windows-loader') })
  let calls = 0
  const execute = (method: string, params: Record<string, unknown>, signal = new AbortController().signal) => ctx.tools.execute({
    agent: handle.agent, signal, callId: ToolCallId('windows-' + ++calls), name: 'cua', arguments: { method, params },
  })
  return { ctx, execute, handle, questions: () => questions, audit: async () => (await readFile(audit, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { event: string; method?: string }) }
}

it('enforces application denial before observation and does not ask again or replay input', async () => {
  const f = await fixture('Deny')
  const selected = await f.execute('getApp', { selector: '17' })
  expect(JSON.stringify(selected.content)).toContain('APP_ACCESS_DENIED')
  expect((await f.execute('getApp', { selector: '17' })).isError).toBe(true)
  expect(f.questions()).toBe(1)
  expect((await f.audit()).filter(row => row.event === 'call').map(row => row.method)).toEqual(['getApp', 'getApp'])
})

it('admits screenshots through an explicit target without a model route and removes registrations on unload', async () => {
  const f = await fixture('Allow for this task')
  const selected = await f.execute('getApp', { selector: '17' })
  expect(selected.isError).toBe(false)
  const value = selected.value as { appHandle: string }
  const state = await f.execute('getState', { appHandle: value.appHandle })
  expect(state.isError).toBe(false)
  expect(JSON.stringify(state.content)).toContain('Count: 0')
  const capture = await f.execute('screenshot', { appHandle: value.appHandle, windowId: 7 })
  expect(capture.isError).toBe(false)
  expect(capture.content.some(block => block.type === 'image')).toBe(true)
  expect((await f.audit()).filter(row => row.event === 'call').map(row => row.method)).toEqual(['getApp', 'getState', 'screenshot'])
  const tools = f.ctx.tools
  await f.handle.dispose()
  const provider = [...f.ctx.loader.entries()].find(entry => entry.options.id === 'cua')
  expect(provider?.fiber).toBeDefined()
  await provider!.fiber!.dispose()
  expect(tools.get('cua')).toBeUndefined()
})
