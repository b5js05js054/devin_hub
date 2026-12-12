/** Historical Team usage, explicit selections, and independent forks through Loader and real JSONL. */
import { expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { buildForkSeed, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { TeamTaskId } from '../src/index.ts'
import { LEGACY_ROOT, legacyModeFixture } from './legacy-mode-fixture.ts'

function modeEvents(agent: Agent) {
  return agent.session.snapshotEvents().filter(event => event.type === 'team/mode').map(event => event.data)
}

it('restores a no-mode V4 board and allows list, create, and CAS update without writing a mode', async () => {
  const fixture = await legacyModeFixture('board')
  const first = await fixture.open()
  const { agent: lead } = await first.resume()
  expect(first.ctx.agentTeams.listTasks(lead)).toMatchObject([{
    id: 'task-1', revision: 2, subject: 'Review legacy board',
    description: 'Existing Team work updated before restart', ready: true,
  }])
  expect(modeEvents(lead)).toEqual([])
  expect(first.ctx.agentTeams.isEnabled(lead)).toBe(true)
  expect(first.ctx.sessionProjections.snapshot(lead.session, ['agentTeam']).values.agentTeam?.enabled).toBe(true)
  const created = await first.ctx.agentTeams.createTask(lead, { subject: 'New work', description: 'Continue the old Team' })
  expect(created).toMatchObject({ id: 'task-2', revision: 1, status: 'pending' })
  await expect(first.ctx.agentTeams.updateTask(lead, {
    taskId: TeamTaskId('task-1'), expectedRevision: 2, action: 'edit', description: 'Continued after recovery',
  })).resolves.toMatchObject({ id: 'task-1', revision: 3, description: 'Continued after recovery' })
  await first.dispose()

  const second = await fixture.open()
  const resumed = (await second.resume()).agent
  expect(second.ctx.agentTeams.isEnabled(resumed)).toBe(true)
  expect(second.ctx.agentTeams.listTasks(resumed)).toMatchObject([
    { id: 'task-1', revision: 3, description: 'Continued after recovery' }, { id: 'task-2', revision: 1 },
  ])
  expect(modeEvents(resumed)).toEqual([])
})

it('restores a no-mode V4 member and can spawn a new teammate through the real provider', async () => {
  const fixture = await legacyModeFixture('member')
  const host = await fixture.open()
  const { agent: lead } = await host.resume()
  expect(host.ctx.agentTeams.listMembers(lead)).toMatchObject([
    { name: 'lead', role: 'lead' }, { name: 'reviewer', role: 'teammate', status: 'inactive' },
  ])
  expect(host.ctx.agentTeams.isEnabled(lead)).toBe(true)
  const result = await host.ctx.agentTeams.spawnTeammate(lead, {
    name: 'new-worker', description: 'Resume the existing workflow', prompt: [{ type: 'text', text: 'Finish the task' }],
    provider: 'spawn', context: 'fresh', signal: new AbortController().signal,
  })
  expect(result.member).toMatchObject({ name: 'new-worker', role: 'teammate' })
  expect(host.ctx.agentTeams.listMembers(lead).map(member => member.name)).toContain('new-worker')
  expect(modeEvents(lead)).toEqual([])
})

it.each([
  { label: 'before', before: [false], after: [] },
  { label: 'after', before: [], after: [false] },
])('keeps an explicit false $label legacy task facts disabled despite a new global default', async ({ before, after }) => {
  const fixture = await legacyModeFixture('board', { before, after })
  const host = await fixture.open({ defaultEnabled: true })
  const { agent: lead } = await host.resume()
  expect(host.ctx.agentTeams.listTasks(lead)).toMatchObject([{ id: 'task-1', revision: 2 }])
  expect(host.ctx.agentTeams.isEnabled(lead)).toBe(false)
  expect(host.ctx.sessionProjections.snapshot(lead.session, ['agentTeam']).values.agentTeam?.enabled).toBe(false)
  await expect(host.ctx.agentTeams.createTask(lead, { subject: 'Refused', description: 'Explicitly disabled' }))
    .rejects.toMatchObject({ code: 'TEAM_DISABLED' })
  await expect(host.ctx.agentTeams.updateTask(lead, {
    taskId: TeamTaskId('task-1'), expectedRevision: 2, action: 'edit', description: 'Refused',
  })).rejects.toMatchObject({ code: 'TEAM_DISABLED' })
  expect(modeEvents(lead)).toEqual([{ enabled: false }])
})

it('does not re-enable an explicitly disabled legacy roster during HMR or restart', async () => {
  const fixture = await legacyModeFixture('member', { before: [false] })
  const first = await fixture.open({ defaultEnabled: true })
  const { agent: lead } = await first.resume()
  expect(first.ctx.agentTeams.isEnabled(lead)).toBe(false)
  await first.reloadTeam({ defaultEnabled: true })
  expect(first.ctx.agentTeams.isEnabled(lead)).toBe(false)
  expect(first.ctx.agentTeams.listMembers(lead)).toMatchObject([{ name: 'lead' }, { name: 'reviewer' }])
  await expect(first.ctx.agentTeams.spawnTeammate(lead, {
    name: 'blocked', description: 'Explicit false must refuse spawn', prompt: [],
    context: 'fresh', provider: 'spawn', signal: new AbortController().signal,
  })).rejects.toMatchObject({ code: 'TEAM_DISABLED' })
  expect(modeEvents(lead)).toEqual([{ enabled: false }])
  await first.dispose()

  const second = await fixture.open({ defaultEnabled: true })
  const resumed = (await second.resume()).agent
  expect(second.ctx.agentTeams.isEnabled(resumed)).toBe(false)
  expect(modeEvents(resumed)).toEqual([{ enabled: false }])
})

it.each([
  { choices: [false, true], enabled: true },
  { choices: [true, false], enabled: false },
])('honors the last explicit selection $choices on a stored ordinary Session', async ({ choices, enabled }) => {
  const fixture = await legacyModeFixture('ordinary', { before: choices })
  const host = await fixture.open({ defaultEnabled: !enabled })
  const { agent: lead } = await host.resume()
  expect(host.ctx.agentTeams.isEnabled(lead)).toBe(enabled)
  if (enabled) {
    await expect(host.ctx.agentTeams.createTask(lead, { subject: 'Enabled', description: 'Explicit selection' }))
      .resolves.toMatchObject({ id: 'task-1' })
  } else {
    await expect(host.ctx.agentTeams.createTask(lead, { subject: 'Refused', description: 'Explicit selection' }))
      .rejects.toMatchObject({ code: 'TEAM_DISABLED' })
  }
  expect(modeEvents(lead)).toEqual(choices.map(value => ({ enabled: value })))
})

it('keeps a brand-new blank Session disabled with no mode or Team facts', async () => {
  const fixture = await legacyModeFixture()
  const host = await fixture.open()
  const { agent: lead } = await host.ctx.agents.create({ sessionId: LEGACY_ROOT })
  expect(host.ctx.agentTeams.isEnabled(lead)).toBe(false)
  expect(host.ctx.agentTeams.listTasks(lead)).toEqual([])
  await expect(host.ctx.agentTeams.createTask(lead, { subject: 'Refused', description: 'Blank Session' }))
    .rejects.toMatchObject({ code: 'TEAM_DISABLED' })
  expect(modeEvents(lead)).toEqual([])
})

it.each(['ordinary', 'foreign'] as const)('does not infer Team usage from a stored $0 Session', async (name) => {
  const fixture = await legacyModeFixture(name)
  const host = await fixture.open()
  const { agent: lead } = await host.resume()
  expect(host.ctx.agentTeams.listTasks(lead)).toEqual([])
  expect(host.ctx.agentTeams.isEnabled(lead)).toBe(false)
  await expect(host.ctx.agentTeams.createTask(lead, { subject: 'Refused', description: 'No owned Team facts' }))
    .rejects.toMatchObject({ code: 'TEAM_DISABLED' })
  expect(modeEvents(lead)).toEqual([])
})

it('keeps a no-mode legacy board enabled when the Team service is reloaded', async () => {
  const fixture = await legacyModeFixture('board')
  const host = await fixture.open()
  const { agent: lead } = await host.resume()
  await host.reloadTeam({ defaultEnabled: false })
  expect(host.ctx.agentTeams.isEnabled(lead)).toBe(true)
  await expect(host.ctx.agentTeams.createTask(lead, { subject: 'After HMR', description: 'Existing Team' }))
    .resolves.toMatchObject({ id: 'task-2' })
  expect(modeEvents(lead)).toEqual([])
})

it('forks an independent default-off Team and preserves its own false across facts, HMR, and restart', async () => {
  const fixture = await legacyModeFixture('board', { after: [true] })
  const first = await fixture.open()
  const { agent: parent } = await first.resume()
  const events = parent.session.snapshotEvents()
  const boundary = events.at(-1)!.seq
  const fork = (await first.ctx.agents.create({
    sessionId: SessionId('independent-fork'),
    meta: { parentSession: parent.id, isSeeded: true },
    seed: buildForkSeed(events, boundary), inheritedEventCount: SessionLogOffset(boundary + 1),
  })).agent
  expect(first.ctx.agentTeams.isEnabled(fork)).toBe(false)
  expect(first.ctx.agentTeams.listTasks(fork)).toEqual([])
  await first.ctx.agentTeams.setEnabled(fork, false)
  await first.reloadTeam({ defaultEnabled: true })
  expect(first.ctx.agentTeams.isEnabled(fork)).toBe(false)
  await first.ctx.sessions.flush(fork.session)
  await first.dispose()

  const second = await fixture.open({ defaultEnabled: true })
  const resumed = (await second.ctx.agents.resume({ resumeSessionId: fork.id })).agent
  expect(second.ctx.agentTeams.isEnabled(resumed)).toBe(false)
  expect(second.ctx.agentTeams.listTasks(resumed)).toEqual([])
  await expect(second.ctx.agentTeams.createTask(resumed, { subject: 'Refused', description: 'Own false survives fork recovery' }))
    .rejects.toMatchObject({ code: 'TEAM_DISABLED' })
  expect(modeEvents(resumed)).toEqual([{ enabled: true }, { enabled: false }])
})
