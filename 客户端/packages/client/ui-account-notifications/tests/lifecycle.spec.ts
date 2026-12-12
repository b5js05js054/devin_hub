// @vitest-environment jsdom
/** Account notifications retain shown foreground copy but never publish ended-account replies. */
import { act, cleanup } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { AccountNotification, AccountNotificationId } from '@deepseek-ai/dsh-deepseek-account/types'
import { NotificationController } from '../src/client/controller.ts'
import { platformClient } from './platform-client-fixture.tsx'

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

it('composes the notification UI through Loader and clears real account notices on sign-out and disposal', async () => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const fixture = await platformClient()
  await act(async () => { await fixture.grant() })
  expect(await fixture.view.findByRole('heading', { name: 'Account news' })).toBeTruthy()
  await act(async () => { await fixture.ctx.remote.account.signOut({ version: '0.0.0-test', locale: 'en', timezoneOffsetSeconds: 0 }) })
  await expect.poll(() => fixture.view.queryByRole('heading')).toBeNull()
  await act(async () => { await fixture.entry().dispose() })
  expect(fixture.ctx.slots.entries('settings.launcher.notifications')).toHaveLength(0)
})

it('retains a shown notice omitted by later lists, refreshes its language, and ignores ended-account replies', async () => {
  const id = 'notice' as AccountNotificationId
  let list: readonly AccountNotification[] = [{ id, createdAt: '2026-12-01T12:00:00Z', displayUntil: null,
    title: 'English', body: 'Account notice', actions: [] }]
  const controller = new NotificationController({
    pollIntervalMs: () => 600_000,
    read: async () => ({ nextPollAfterSeconds: 37, notifications: list }),
    content: async (id, language) => ({ id, createdAt: '2026-12-01T12:00:00Z', displayUntil: null,
      title: language === 'zh' ? '中文' : 'English', body: 'Account notice', actions: [] }),
    report: async () => true,
  })
  onTestFinished(() => { controller.end() })
  await controller.begin('en')
  controller.shown(id)
  list = []
  await controller.refresh()
  expect(controller.source.getSnapshot().notices[0]?.title).toBe('English')
  await controller.setLocale('zh')
  expect(controller.source.getSnapshot().notices[0]?.title).toBe('中文')
  controller.end()
  expect(controller.source.getSnapshot().notices).toEqual([])
})
