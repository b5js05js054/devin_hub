import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as storageDomain from '@deepseek-ai/dsh-storage-domain'
import * as storageJson from '@deepseek-ai/dsh-storage-json'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { expect, it, onTestFinished, vi } from 'vitest'
import { externalTestParent } from '../../subagent/tests/external-activation-helpers.ts'
import { mountWorkingDirectoryFixture } from '../../subagent/tests/working-directory-fixture.ts'
import * as acp from '../src/index.ts'

const fixture = fileURLToPath(new URL('../../../../examples/acp-session/text-assistant.mjs', import.meta.url))

async function setup(options: Partial<acp.Config> = {}, beforeBookmarkPut?: () => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-acp-review-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  })
  await ctx.plugin(SessionProjectionRegistry)
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(Storage)
  await ctx.plugin(storageJson, { root })
  if (beforeBookmarkPut) {
    const kv = ctx.storage.backend.get('json').kv!
    const open = kv.open.bind(kv)
    vi.spyOn(kv, 'open').mockImplementation(async (descriptor) => {
      const unit = await open(descriptor)
      const put = unit.putRecord.bind(unit)
      vi.spyOn(unit, 'putRecord').mockImplementation(async (...args) => {
        await beforeBookmarkPut()
        await put(...args)
      })
      return unit
    })
  }
  await ctx.plugin(storageDomain, { backend: 'json' })
  await ctx.plugin(CommandRuntime)
  const parent = await externalTestParent(ctx, root)
  const config = { providerName: 'reviewer', sessionCommand: 'review', command: process.execPath, args: [fixture, root], permission: 'reject' as const, env: {}, ...options }
  const fiber = ctx.plugin(acp, config)
  await fiber
  await expect.poll(() => ctx.commands.find(parent, 'review')).toBeDefined()
  const invoke = async (line: string, agent = parent) => (
    await ctx.commands.execute(agent, '/review ' + line, [], new AbortController().signal)
  )?.result
  return { ctx, parent, config, fiber, invoke, root }
}

it('sends successive human messages to the selected local ACP session', async () => {
  const { invoke } = await setup()
  expect(await invoke('new')).toMatchObject({ kind: 'success' })
  expect(await invoke('send apple')).toMatchObject({ kind: 'success' })
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: apple' })
  expect(await invoke('send previous')).toMatchObject({ kind: 'success' })
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: apple' })
})

async function readTicket(invoke: Awaited<ReturnType<typeof setup>>['invoke']) {
  await expect.poll(async () => (await invoke('status'))?.text).toMatch(/^Approval ([a-f0-9-]+)\n/u)
  const text = (await invoke('status'))?.text ?? ''
  return { id: /^Approval ([a-f0-9-]+)/u.exec(text)![1]!, text }
}

it('requires a fresh human decision on each displayed text review', async () => {
  const { invoke, ctx, root } = await setup()
  const other = await externalTestParent(ctx, root)
  await invoke('new')
  await invoke('send review apples')
  const first = await readTicket(invoke)
  expect(first.text).toContain('"text":"apples"')
  expect((await invoke('allow ' + first.id, other))?.kind).toBe('error')
  expect((await invoke('allow ' + first.id))?.kind).toBe('success')
  expect((await invoke('allow ' + first.id))?.kind).toBe('error')
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: Reviewed apples' })
  await invoke('send review oranges')
  const second = await readTicket(invoke)
  expect(second.id).not.toBe(first.id)
  expect((await invoke('allow ' + first.id))?.kind).toBe('error')
  expect((await invoke('reject ' + second.id))?.kind).toBe('success')
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: Review denied' })
  expect((await invoke('allow ' + second.id))?.kind).toBe('error')
})

it('restores only the owning parent bookmark and never carries an approval across cancellation', async () => {
  const { invoke, ctx, config, fiber, root, parent } = await setup()
  const other = await externalTestParent(ctx, root)
  await invoke('new')
  await invoke('send apple')
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: apple' })
  await invoke('send review stale')
  const first = await readTicket(invoke)
  expect(await invoke('cancel')).toMatchObject({ kind: 'success' })
  expect(await invoke('allow ' + first.id)).toMatchObject({ kind: 'error' })
  expect(await invoke('resume', other)).toMatchObject({ kind: 'error' })
  await fiber.dispose()
  expect(ctx.commands.find(parent, 'review')).toBeUndefined()
  await ctx.plugin(acp, config)
  await expect.poll(() => ctx.commands.find(parent, 'review')).toBeDefined()
  expect(await invoke('resume')).toMatchObject({ kind: 'success' })
  expect(await invoke('allow ' + first.id)).toMatchObject({ kind: 'error' })
  await invoke('send previous')
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: apple' })
  await invoke('send review second')
  const second = await readTicket(invoke)
  expect(await invoke('disconnect')).toMatchObject({ kind: 'success' })
  expect(await invoke('allow ' + second.id)).toMatchObject({ kind: 'error' })
})

it.each(['load', 'none'])('uses only the recovery capability advertised by the peer (%s)', async (recovery) => {
  const { invoke } = await setup({ env: { ACP_FIXTURE_RECOVERY: recovery } })
  await invoke('new')
  await invoke('send original')
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: original' })
  await invoke('disconnect')
  if (recovery === 'none') {
    const refused = await invoke('resume')
    expect(refused?.kind).toBe('error')
    expect(refused?.text).toContain('did not advertise')
    expect((await invoke('send overwrite'))?.kind).toBe('error')
  } else {
    expect(await invoke('resume')).toMatchObject({ kind: 'success', text: 'Resumed.' })
    await invoke('send previous')
    await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: original' })
  }
})

it('expires an unanswered review with its turn', async () => {
  const { invoke } = await setup({ sessionTimeoutMs: 30_000 })
  expect((await invoke('new'))?.kind).toBe('success')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let question: Awaited<ReturnType<typeof readTicket>>
  try {
    await invoke('send review expiring')
    question = await readTicket(invoke)
    vi.advanceTimersByTime(30_000)
  } finally { vi.useRealTimers() }
  expect(await invoke('status')).toMatchObject({ kind: 'error', text: 'The ACP operation expired. Resume and check the session.' })
  expect((await invoke('allow ' + question.id))?.kind).toBe('error')
})

it('rejects model activation of a human-selected provider', async () => {
  const { ctx, parent, root } = await setup()
  await expect(ctx.subagents.startActivation({ provider: 'reviewer', label: 'review', delivery: 'caller',
    request: { cwd: root, parent, prompt: [{ type: 'text', text: 'unused' }] }, signal: new AbortController().signal,
  })).rejects.toThrow('human session command')
})

it('delivers ACP cancellation before closing a cooperative local peer', async () => {
  const markers = await mkdtemp(join(tmpdir(), 'acp-cancel-observed-'))
  onTestFinished(() => rm(markers, { recursive: true, force: true }))
  const ready = join(markers, 'ready')
  const cancelled = join(markers, 'cancelled')
  const { invoke } = await setup({
    args: [fileURLToPath(new URL('./mock-acp-server.ts', import.meta.url))],
    env: { MOCK_HANG: '1', MOCK_READY_FILE: ready, MOCK_CANCEL_FILE: cancelled },
  })
  expect((await invoke('new'))?.kind).toBe('success')
  await invoke('send pending')
  await expect.poll(() => existsSync(ready)).toBe(true)
  expect((await invoke('cancel'))?.kind).toBe('success')
  expect(await readFile(cancelled, 'utf8')).toBe('cancelled')
})

it('publishes a newly created session only after its bookmark is durable', async () => {
  const saving = Promise.withResolvers<undefined>()
  const write = Promise.withResolvers<undefined>()
  const { invoke } = await setup({}, () => { saving.resolve(undefined); return write.promise })
  const opening = invoke('new')
  try {
    await saving.promise
    expect(await invoke('status')).toMatchObject({ text: 'Connecting.' })
    expect(await invoke('send too early')).toMatchObject({ kind: 'error' })
    const closing = invoke('disconnect')
    const restoring = invoke('resume')
    write.resolve(undefined)
    expect(await opening).toMatchObject({ kind: 'error' })
    expect(await closing).toMatchObject({ kind: 'success' })
    expect(await restoring).toMatchObject({ text: 'Resumed.' })
  } finally {
    write.resolve(undefined)
    await opening
  }
})

it('bounds complete UTF-8 responses and declines oversized input before delivery', async () => {
  const { invoke } = await setup({ sessionMaxBytes: 16 })
  await invoke('new')
  expect((await invoke('send ' + '🍐'.repeat(5)))?.kind).toBe('error')
  await invoke('send 🍐x')
  await expect.poll(() => invoke('status')).toMatchObject({ text: 'Assistant: 🍐x' })
  await invoke('send 🍐xx')
  await expect.poll(() => invoke('status')).toMatchObject({ kind: 'error', text: 'The assistant response exceeds the configured byte limit. Resume to continue.' })
})

it('invalidates a displayed permission when the local child exits unexpectedly', async () => {
  const { ctx, invoke } = await setup()
  const localSpawn = ctx.subprocess.spawn.bind(ctx.subprocess)
  let peer: SubprocessHandle | undefined
  vi.spyOn(ctx.subprocess, 'spawn').mockImplementation((spec) => {
    peer = localSpawn(spec)
    return peer
  })
  await invoke('new')
  await invoke('send review pending')
  const { id } = await readTicket(invoke)
  if (!peer) throw new Error('The local peer was not spawned')
  peer.terminate()
  await peer.waitForExit()
  await expect.poll(() => invoke('status')).toMatchObject({ kind: 'error' })
  expect((await invoke('allow ' + id))?.kind).toBe('error')
  expect((await invoke('resume'))?.text).toBe('Resumed.')
  expect((await invoke('allow ' + id))?.kind).toBe('error')
})
