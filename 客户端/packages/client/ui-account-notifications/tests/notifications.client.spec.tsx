// @vitest-environment jsdom
import { cleanup } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as notifications from '../src/client/index.ts'

afterEach(cleanup)
it('clearly reports an absent notification provider without opening a relay account', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx); locale.setLocale('en')
  runtime.ctx.provide('locale', locale); runtime.ctx.slots.installLocale(locale)
  await runtime.declare({ 'settings.launcher.notifications': { kind: 'list', scope: 'root' } })
  await runtime.mount(notifications)
  const { view } = runtime.renderSlot('settings.launcher.notifications', { visible: true, openAccount() { throw new Error('No account action was requested') } })
  expect(view.getByRole('status').textContent).toContain('Account notifications are unavailable in this deployment')
  expect(view.queryByRole('button')).toBeNull()
})
