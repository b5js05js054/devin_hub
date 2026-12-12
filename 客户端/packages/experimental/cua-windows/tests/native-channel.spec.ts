/** Real helper-process streams with hardware observations and input replaced by a fixture. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import { NativeClient, type NativeClientConfig } from '@deepseek-ai/dsh-cua/native-client'
import { expect, it, onTestFinished } from 'vitest'
import { createNativeChannel } from '../src/native-channel.ts'

const helper = fileURLToPath(new URL('./fixtures/helper.mjs', import.meta.url))

it('keeps one helper connection, surfaces refusals and unknown outcomes without replay, and joins disposal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cua-channel-'))
  const ctx = new Context()
  await ctx.plugin(Subprocess)
  const log = join(root, 'audit.jsonl')
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const config: NativeClientConfig = { helperPath: process.execPath, cwd: root, timeoutMs: 5000, connectTimeoutMs: 2000,
    screenshotTimeoutMs: 1000, axTimeoutMs: 1000, maxRequestBytes: 4096, maxResponseBytes: 4096, graceMs: 1000, textEventIntervalMs: 0 }
  const owner = { subprocess: { spawn: (spec: Parameters<typeof ctx.subprocess.spawn>[0]) => ctx.subprocess.spawn({ ...spec,
    argv: [process.execPath, helper, ...spec.argv.slice(1)], env: { ...spec.env, CUA_FIXTURE_LOG: log } }) } }
  const client = new NativeClient(owner, config, (owner, config) => createNativeChannel(owner, config, 25))
  onTestFinished(() => client.dispose())
  const signal = new AbortController().signal
  const selected = await client.request('getApp', { selector: '17' }, signal)
  expect(selected).toMatchObject({ pid: 17, name: 'Fixture' })
  await expect(client.request('click', { appHandle: 'fixture', snapshotId: 's', elementIndex: 7 }, signal)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
  await expect(client.request('click', { appHandle: 'fixture', snapshotId: 's', elementIndex: 8 }, signal)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' })
  const cancellation = new AbortController()
  const pending = client.request('click', { appHandle: 'fixture', snapshotId: 's', elementIndex: 9 }, cancellation.signal)
  const cancelled = expect(pending).rejects.toMatchObject({ code: 'NATIVE_CANCELLED' })
  await expect.poll(async () => (await readFile(log, 'utf8')).includes('\"elementIndex\":9')).toBe(true)
  cancellation.abort()
  await cancelled
  expect(await client.request('getState', { appHandle: 'fixture' }, signal)).toMatchObject({ tree: '[0] Button Count: 1' })
  await client.dispose()
  const audit = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { event: string; method?: string })
  expect(audit.filter(row => row.event === 'call').map(row => row.method)).toEqual(['getApp', 'click', 'click', 'click', 'getState'])
  expect(audit.filter(row => row.event === 'cancel')).toHaveLength(1)
  expect(audit.filter(row => row.event === 'start')).toHaveLength(1)
  expect(audit.at(-1)?.event).toBe('end')
})
