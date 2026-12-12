/** User channel selection exercises native confirmation and the real coordinator with an external fake updater. */
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppUpdater } from 'electron-updater'
import { expect, it, onTestFinished, vi } from 'vitest'
import { DesktopUpdater } from '../src/updater.ts'
import { DesktopUpdateSettings } from '../src/update-settings.ts'
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => 'unused-shell-log-directory' } }))
vi.mock('electron-updater', () => ({ default: { autoUpdater: {} } }))
const { DesktopUpdateCoordinator } = await import('../src/update-coordinator.ts')

it('requires native nightly confirmation and preserves the selection on cancellation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-channel-confirm-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const settings = new DesktopUpdateSettings(root)
  await settings.initialize()
  const external = Object.assign(new EventEmitter(), { checkForUpdates: async () => null }) as AppUpdater
  const coordinator = new DesktopUpdateCoordinator(state => state, async () => false, external, () => true, () => '0.2.2-rc.7')
  onTestFinished(() => coordinator.dispose())
  let accepted = false
  let prompts = 0
  const updater = new DesktopUpdater(settings, coordinator, { confirmNightly: async () => { prompts++; return accepted } })
  expect(await updater.select('nightly')).toBe('cancelled')
  expect(prompts).toBe(1)
  expect(await settings.load()).toMatchObject({ channel: 'stable', unlocked: false })
  accepted = true
  expect(await updater.select('nightly')).toBe('applied')
  expect(await settings.load()).toMatchObject({ channel: 'nightly', unlocked: true })
  await updater.select('develop')
  await updater.select('nightly')
  expect(prompts).toBe(2)
  expect(await readFile(settings.path, 'utf8')).toContain('\"channelUnlocked\": true')
  await expect(updater.select('unknown')).rejects.toThrow()
})
