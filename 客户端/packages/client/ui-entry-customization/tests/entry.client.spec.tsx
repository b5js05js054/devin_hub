// @vitest-environment jsdom
import { cleanup, fireEvent } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type {} from '../src/types.ts'
import * as entry from '../src/client/index.ts'

afterEach(cleanup)
it('prepares an unsent Creator draft only after a menu action and releases its rows on unload', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx); locale.setLocale('en')
  runtime.ctx.provide('locale', locale); runtime.ctx.slots.installLocale(locale)
  const drafts: object[] = []
  runtime.ctx.provide('uiWorkspace', { startSession: (_workspace: unknown, options: object) => { drafts.push(options) } })
  await runtime.declare({ 'sidebar.panellist.actions': { kind: 'list', scope: 'root' } })
  const fiber = await runtime.mount(entry)
  const { view } = runtime.renderSlot('sidebar.panellist.actions', { onDismiss() {} })
  expect(drafts).toHaveLength(0)
  fireEvent.click(view.getByRole('menuitem', { name: 'Create your plugin' }))
  expect(drafts).toEqual([{ agentPreset: 'cordis', prompt: 'Create a plugin for the left sidebar. Prepare a plan I can review before implementation.', whenDraftExists: 'append' }])
  await fiber.dispose()
  expect(runtime.ctx.slots.entries('sidebar.panellist.actions')).toHaveLength(0)
})
