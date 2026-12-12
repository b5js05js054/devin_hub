/** Inbox waiting and plugin lifetime through the real Loader and tool executor. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Control from '../src/index.ts'

async function host() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-inbox-wait-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  const configPath = join(directory, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    { name: 'cordis:loop', config: { agents: [] } }, { name: 'cordis:subagents' },
    { id: 'control', name: 'cordis:control' },
  ]))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, loop: AgentLoop, subagents: Subagents, control: Control })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const { agent } = await ctx.agents.create({ sessionId: SessionId('caller') })
  let calls = 0
  const wait = (signal = new AbortController().signal, rootCallId?: ReturnType<typeof ToolCallId>) => ctx.tools.execute({
    name: 'wait_agent', agent, signal, callId: ToolCallId(`wait-${++calls}`), arguments: { timeout_ms: 10_000 },
    ...(rootCallId === undefined ? {} : { rootCallId }),
  })
  const insert = () => {
    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'steer now' }] })
    agent.inbox.append('next-step', message)
    return message.id
  }
  return { ctx, agent, wait, insert }
}

it('returns for the callers already pending next-step input without consuming it', async () => {
  const { agent, wait, insert } = await host()
  const id = insert()
  const result = await wait()
  expect(result.isError).toBe(false)
  expect(result.content).toContainEqual({ type: 'text', text: '{"timedOut":false}' })
  expect(agent.inbox.nextStep.map(message => message.id)).toEqual([id])
})

it('wakes for newly inserted input while preserving the accepted inbox identity', async () => {
  const { agent, wait, insert } = await host()
  const waiting = wait()
  const id = insert()
  const result = await waiting
  expect(result.isError).toBe(false)
  expect(result.content).toContainEqual({ type: 'text', text: '{"timedOut":false}' })
  expect(agent.inbox.nextStep[0]?.id).toBe(id)
})

it('does not spin on previously reported input in one root call and admits a later message', async () => {
  const { wait, insert } = await host()
  const root = ToolCallId('one-program')
  insert()
  expect((await wait(undefined, root)).isError).toBe(false)
  const controller = new AbortController()
  const waiting = wait(controller.signal, root)
  controller.abort(new Error('no new input'))
  expect((await waiting).isError).toBe(true)
  insert()
  expect((await wait(undefined, root)).isError).toBe(false)
})

it('unloading the contributing fiber stops the wait and removes every control tool', async () => {
  const { ctx, wait } = await host()
  const entered = Promise.withResolvers<void>()
  ctx.on('tools/execute', (exec, next) => {
    const result = next()
    if (exec.name === 'wait_agent') entered.resolve()
    return result
  })
  const waiting = wait()
  await entered.promise
  const entry = [...ctx.loader.entries()].find(item => item.options.id === 'control')!
  await entry.fiber!.dispose()
  const result = await waiting
  expect(result.isError).toBe(true)
  expect(result.error?.info?.code).toBe('WAIT_UNAVAILABLE')
  expect(ctx.tools.get('wait_agent')).toBeUndefined()
  expect(ctx.tools.get('send_message')).toBeUndefined()
  expect(ctx.tools.get('interrupt_agent')).toBeUndefined()
})
