/** Default-off mode and shared board selection through the real Loader. */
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
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Subagents from '@deepseek-ai/dsh-subagent'
import Team from '@deepseek-ai/dsh-experimental-agent-team'
import * as TeamTools from '@deepseek-ai/dsh-experimental-tool-agent-team'

async function host(storage?: string) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-team-mode-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  const root = storage ?? join(directory, 'sessions')
  const configPath = join(directory, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    { name: 'cordis:persistence', config: { root } }, { name: 'cordis:loop', config: { agents: [] } },
    { name: 'cordis:subagents' }, { name: 'cordis:team' }, { id: 'team-tools', name: 'cordis:team-tools' },
  ]))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, persistence: Jsonl, loop: AgentLoop,
    subagents: Subagents, team: Team, 'team-tools': TeamTools })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const handle = storage === undefined
    ? await ctx.agents.create({ sessionId: SessionId('root') })
    : await ctx.agents.resume({ resumeSessionId: SessionId('root') })
  return { ctx, lead: handle.agent, root }
}

it('does not grant shared board tools or direct mutations before Team mode is explicitly enabled', async () => {
  const { ctx, lead } = await host()
  expect(ctx.tools.get('team_task_create', lead)).toBeUndefined()
  await expect(ctx.agentTeams.createTask(lead, { subject: 'disabled', description: 'must refuse' }))
    .rejects.toMatchObject({ code: 'TEAM_DISABLED' })
})

it('persists selection without deleting tasks and restores the same disabled board after restart', async () => {
  const first = await host()
  expect(first.ctx.tools.get('team_task_create', first.lead)).toBeUndefined()
  await first.ctx.agentTeams.setEnabled(first.lead, true)
  expect(first.ctx.tools.get('team_task_create', first.lead)).toBeDefined()
  const task = await first.ctx.agentTeams.createTask(first.lead, { subject: 'review', description: 'review source' })
  await first.ctx.agentTeams.setEnabled(first.lead, false)
  expect(first.ctx.agentTeams.listTasks(first.lead)).toMatchObject([{ id: task.id, subject: 'review' }])
  expect(first.ctx.tools.get('team_task_create', first.lead)).toBeUndefined()
  await first.ctx.fiber.dispose()
  const second = await host(first.root)
  expect(second.ctx.agentTeams.isEnabled(second.lead)).toBe(false)
  expect(second.ctx.agentTeams.listTasks(second.lead)).toMatchObject([{ id: task.id, subject: 'review' }])
  expect(second.lead.session.snapshotEvents().filter(event => event.type === 'team/mode').map(event => event.data))
    .toEqual([{ enabled: true }, { enabled: false }])
})

it('unloading the Team tool contribution removes tools without changing durable selection or tasks', async () => {
  const { ctx, lead } = await host()
  expect(ctx.tools.get('team_task_create', lead)).toBeUndefined()
  await ctx.agentTeams.setEnabled(lead, true)
  const task = await ctx.agentTeams.createTask(lead, { subject: 'task', description: 'durable' })
  const entry = [...ctx.loader.entries()].find(item => item.options.id === 'team-tools')!
  await entry.fiber!.dispose()
  expect(ctx.tools.get('team_task_create', lead)).toBeUndefined()
  expect(ctx.agentTeams.isEnabled(lead)).toBe(true)
  expect(ctx.agentTeams.getTask(lead, task.id).subject).toBe('task')
})
