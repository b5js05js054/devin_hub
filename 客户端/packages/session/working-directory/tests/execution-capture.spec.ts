/** Operation-local directory capture keeps validation lazy and recovery conditional. */
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import Fs from '@deepseek-ai/dsh-fs-local'
import Directory from '../src/index.ts'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-directory-capture-')))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(Fs, { cwd: root })
  await ctx.plugin(Directory, { defaultDirectory: root })
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(SessionId('directory-capture'), {}, { cwd: root })
  return { ctx, root, agent, harness }
}

it('captures without committing or inspecting the directory until requested', async () => {
  const f = await fixture()
  const directory = join(f.root, 'temporary')
  await mkdir(directory)
  await f.ctx.workingDirectory.set(f.agent, directory)
  const pending = f.ctx.workingDirectory.capture(f.agent)
  await rm(directory, { recursive: true })
  expect(f.ctx.workingDirectory.get(f.agent.session)).toBe(directory)
  expect(await pending()).toBe(f.root)
  expect(f.ctx.workingDirectory.get(f.agent.session)).toBe(f.root)
})

it('does not overwrite a newer directory when recovering a captured missing directory', async () => {
  const f = await fixture()
  const older = join(f.root, 'older')
  const newer = join(f.root, 'newer')
  await mkdir(older)
  await mkdir(newer)
  await f.ctx.workingDirectory.set(f.agent, older)
  const pending = f.ctx.workingDirectory.capture(f.agent)
  await f.ctx.workingDirectory.set(f.agent, newer)
  await rm(older, { recursive: true })
  const committed = f.agent.session.snapshotEvents().length
  expect(await pending()).toBe(f.root)
  expect(f.ctx.workingDirectory.get(f.agent.session)).toBe(newer)
  expect(f.agent.session.snapshotEvents().length).toBe(committed)
})

it('preserves cancellation without committing recovery', async () => {
  const f = await fixture()
  const control = new AbortController()
  const pending = f.ctx.workingDirectory.capture(f.agent, control.signal)
  const committed = f.agent.session.snapshotEvents().length
  control.abort(new Error('capture cancelled'))
  await expect(pending()).rejects.toThrow('capture cancelled')
  expect(f.agent.session.snapshotEvents().length).toBe(committed)
})
