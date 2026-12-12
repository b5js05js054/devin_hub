// @vitest-environment jsdom
/** The bot dialog shows only platform-provided scan pages; a refused run never becomes a created bot. */
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'

afterEach(cleanup)

it('keeps the scan pending without a page and shows refusal without claiming creation', async () => {
  const entry = '../src/client/AddBotDialog.tsx'
  const module = await import(entry).catch((error: unknown) => {
    if (error instanceof Error && /Cannot find|Failed to load|does not exist/.test(error.message)) return undefined
    throw error
  })
  expect(module?.AddBotDialog, 'Bots must expose the real create dialog').toBeTypeOf('function')
  const localeEntry = '../src/client/locales.ts'
  const { en } = await import(localeEntry)
  const t = makeTranslate(en)
  const settled = Promise.withResolvers<never>()
  let notify: ((notice: { kind: 'notice'; message: string; url: string }) => void) | undefined
  let cancelled = false
  const Add = module!.AddBotDialog
  const view = render(<Add t={t} platforms={['qq']} workspaces={[]} onClose={() => {}} actions={{
    create: async () => { throw new Error('This test does not create a bot') },
    check: async () => ({ kind: 'unknown', error: 'No bot was created' }),
    dispatchChoices: async () => ({
      presets: [{ id: 'im', name: 'IM' }],
      providers: [{ id: 'mock', name: 'Mock', models: [{ id: 'model', name: 'Model' }] }],
    }),
    provision: (_request: object, onNotice: typeof notify) => {
      notify = onNotice
      return { done: settled.promise, cancel: () => { cancelled = true } }
    },
  }} />)
  fireEvent.click(screen.getByRole('button', { name: en.next }))
  let dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText(en.name), { target: { value: 'Offline bot' } })
  fireEvent.click(await within(dialog).findByRole('button', { name: en.agentPreset + ' ' + en.choose }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'IM' }))
  fireEvent.click(within(dialog).getByRole('button', { name: en.model + ' ' + en.choose }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Model' }))
  fireEvent.change(within(dialog).getByLabelText(en.cwd), { target: { value: 'E:\\work' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.showQr }))
  dialog = screen.getByRole('dialog')
  expect(within(dialog).queryByRole('img', { name: en.qrCode })).toBeNull()
  expect(within(dialog).getByText(en.requesting)).toBeTruthy()
  notify!({ kind: 'notice', message: 'Offline fixture page', url: 'https://q.qq.com/offline-test' })
  await within(dialog).findByRole('img', { name: en.qrCode })
  settled.reject(new Error('Platform refused the offline request'))
  await waitFor(() => { expect(within(dialog).queryByRole('img', { name: en.qrCode })).toBeNull() })
  expect(within(dialog).getByRole('alert')).toBeTruthy()
  expect(screen.queryByText(en.doneTitle)).toBeNull()
  view.unmount()
  expect(cancelled).toBe(false)
})
