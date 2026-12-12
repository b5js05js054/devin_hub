/** The real publisher service rejects approval mismatch before external credentials or transport. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { expect, it, onTestFinished } from 'vitest'
import type DesktopPublisher from '../src/index.ts'

it('rechecks the exact approval before loading publishing credentials through a real Loader composition', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-publisher-auth-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify([{ id: 'publisher', name: new URL('../src/index.ts', import.meta.url).href }]))
  let reads = 0
  const ctx = await boot('publisher-test', config, [], host => {
    provideCmdline(host, { args: ['--help'], exit: () => {} })
    host.provide('desktopPublisherBackend', {
      prepare: async () => ({ approval: 'checked-digest', identity: { version: '0.2.2-rc.7' } }),
      publish: async () => { reads++; return { status: 'complete' } },
    })
  })
  onTestFinished(() => ctx.fiber.dispose())
  const publisher = ctx.get('desktopPublisher') as DesktopPublisher
  await expect(publisher.publish({ runId: '100', attempt: '1' }, 'stale-digest')).rejects.toThrow(/approval/u)
  expect(reads).toBe(0)
  await expect(publisher.publish({ runId: '100', attempt: '1' }, 'checked-digest')).resolves.toEqual({ status: 'complete' })
  expect(reads).toBe(1)
})
