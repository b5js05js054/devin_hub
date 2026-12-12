/** Action admission and receipts through a real cordis.yml Loader tree. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import LlmRuntime, { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Access from '@deepseek-ai/dsh-api-remote-access'
import ActionCards from '../src/index.ts'
import type { ActionCardId } from '../src/types.ts'

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-action-cards-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); await rm(dir, { recursive: true, force: true }) })
  await writeFile(join(dir, 'cordis.yml'), '- name: cordis:sessions\n- name: cordis:projections\n- name: cordis:llm\n- name: cordis:systemPrompt\n- name: cordis:tools\n- name: cordis:agents\n- name: cordis:loop\n  config: { agents: [] }\n- name: cordis:access\n- name: cordis:cards\n')
  const ctx = await boot('cards', join(dir, 'cordis.yml'), [], ctx => {
    owner = ctx
    Object.assign(ctx.loader.builtins, { sessions: Sessions, projections: Projections, llm: LlmRuntime,
      systemPrompt: SystemPrompt, tools: Tools, agents: AgentRegistry, loop: AgentLoop, access: Access, cards: ActionCards })
  })
  const handle = await ctx.agents.create({ sessionId: SessionId('cards-root') })
  const agent = handle.agent
  return { ctx, agent }
}

it('admits a logged proposal without running it and records only the explicit action', async () => {
  const { ctx, agent } = await fixture()
  let executions = 0
  ctx.actionCards.register({ action: 'test', validate: details => details, verbs: { run: { global: true } },
    act: async (agent, proposal) => { executions++; const decision = { cardId: proposal.cardId, action: 'test', phase: 'done' };
      ctx.actionCards.record(agent, decision); return { status: 'settled', decision } } })
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text', text: 'Answer\n```action-card\n{"action":"test","title":"Optional task","brief":"Only after a click","details":{}}\n```' }] })
  agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const cardId = message.id as ActionCardId
  expect(ctx.actionCards.view(agent.session).proposals[cardId]?.title).toBe('Optional task')
  expect(executions).toBe(0)
  expect(await ctx.actionCards.act(agent, cardId, 'run')).toMatchObject({ status: 'settled', decision: { phase: 'done' } })
  expect(executions).toBe(1)
  expect([...agent.session.readonlyView().snapshotEvents()].at(-1)).toMatchObject({ type: 'action-cards/decision', data: { cardId, phase: 'done' } })
})
