import { screen } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply as applySettings, inject as settingsInject } from '@deepseek-ai/dsh-client-ui-settings/client'
import { apply, inject } from '../src/client/apply.ts'
import { ConversationSettingsSchema } from '../src/submission-settings.ts'

export function section(userPrompt: string, revision = 1, backup?: string) {
  return {
    ns: 'ui-conversation', schema: ConversationSettingsSchema.toJSON(),
    value: { busyEnter: 'steer', userPrompt, ...(backup === undefined ? {} : { userPromptBackup: { text: backup } }) }, revision,
    secrets: [], autoGenerate: true, applies: 'live',
  }
}

export function documentWith(userPrompt: string, revision = 1, writable = true, backup?: string) {
  return { ok: true, value: { writable, hasDocument: true, namespaces: [section(userPrompt, revision, backup)] } }
}

export async function mount(initial: Promise<ReturnType<typeof documentWith>> = Promise.resolve(documentWith('From the Host'))) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const describe = vi.fn().mockReturnValue(initial)
  const mutate = vi.fn()
  runtime.remote.provideNamespaces({ settings: { describe, mutate } })
  await runtime.mount({ inject: [...settingsInject], apply: applySettings })
  runtime.ctx.provide('uiWorkspace', { openWorkspace: vi.fn(), openSession: vi.fn() } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({
    'settings.general.item': { kind: 'list', scope: 'root' },
    'shell.overlay': { kind: 'list', scope: 'root' },
  })
  await runtime.mount({ inject: [...inject], apply })
  runtime.renderSlot('shell.overlay', {})
  const row = runtime.renderSlot('settings.general.item', {})
  return { runtime, describe, mutate, row }
}

export function prompt(label = 'User prompt'): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: label })
}

export function button(label = 'Save'): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: label })
}
