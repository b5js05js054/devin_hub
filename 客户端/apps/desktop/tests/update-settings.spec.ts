/** Versioned shell settings preserve user data before channel selection is enabled. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { readDesktopSettings } from '../src/settings.ts'

it('initializes channel settings generation without changing the existing popup default', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-channel-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  expect(readDesktopSettings(root)).toEqual({ updates: { allowTestAuthPopupWindow: false } })
  expect(JSON.parse(await readFile(join(root, 'desktop', 'settings.json'), 'utf8'))).toEqual({
    version: '1', updates: { allowTestAuthPopupWindow: false },
  })
})

it('migrates unversioned nightly eligibility to stable while preserving popup and unknown fields', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-channel-migration-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'desktop'))
  const path = join(root, 'desktop', 'settings.json')
  await writeFile(path, JSON.stringify({
    other: { keep: 'user-data' },
    updates: { allowTestAuthPopupWindow: true, channel: 'nightly', channelUnlocked: true, future: 'keep' },
  }))
  const { DesktopUpdateSettings } = await import('../src/update-settings.ts')
  const settings = new DesktopUpdateSettings(root)
  await expect(settings.initialize()).resolves.toEqual({ kind: 'ready', channel: 'stable', unlocked: false, configVersion: '1' })
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
    version: '1', other: { keep: 'user-data' },
    updates: { allowTestAuthPopupWindow: true, channel: 'stable', future: 'keep' },
  })
  expect(readDesktopSettings(root).updates.allowTestAuthPopupWindow).toBe(true)
})

it('loads public selection and requires a current versioned explicit unlock for nightly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-channel-policy-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'desktop'))
  const path = join(root, 'desktop', 'settings.json')
  await writeFile(path, JSON.stringify({ version: '1', updates: { channel: 'develop' } }))
  const { DesktopUpdateSettings } = await import('../src/update-settings.ts')
  const settings = new DesktopUpdateSettings(root)
  expect(await settings.initialize()).toEqual({ kind: 'ready', channel: 'develop', unlocked: false, configVersion: '1' })
  await writeFile(path, JSON.stringify({ version: '1', updates: { channel: 'nightly' } }))
  expect(await settings.load()).toMatchObject({ channel: 'stable', unlocked: false })
  await settings.save('nightly', true)
  expect(await settings.load()).toMatchObject({ channel: 'nightly', unlocked: true })
  await settings.save('stable', true)
  expect(await settings.load()).toMatchObject({ channel: 'stable', unlocked: true })
  await writeFile(path, '{')
  expect(await settings.load()).toMatchObject({ kind: 'error', error: { problem: { kind: 'invalid' } } })
  await expect(settings.save('stable', false)).rejects.toMatchObject({ problem: { kind: 'invalid' } })
  expect(await readFile(path, 'utf8')).toBe('{')
})
