// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { button, documentWith, mount, prompt, section } from './user-prompt-runtime.client.ts'

usePinnedBrowserLanguages('en-US')

function desktopPicker() {
  const pick = vi.fn()
  vi.stubGlobal('dshDesktop', { promptFiles: { pick } })
  onTestFinished(() => { vi.unstubAllGlobals() })
  return pick
}

it('leaves the prompt untouched when the native file picker is cancelled', async () => {
  const pick = desktopPicker().mockResolvedValue({ kind: 'cancelled' })
  const { mutate } = await mount()
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  expect(pick).toHaveBeenCalledOnce()
  expect(prompt().value).toBe('From the Host')
  expect(screen.queryByRole('button', { name: 'Apply import' })).toBeNull()
  expect(mutate).not.toHaveBeenCalled()
})

const filename = '我的指令 <draft>.zip'
const fileText = '  # How to reply\n\n<a href="/example">原样显示</a>  '
const selected = { kind: 'selected' as const, name: filename, text: fileText }

it('previews the exact filename and plain text until the user cancels or confirms', async () => {
  desktopPicker().mockResolvedValue(selected)
  const { mutate } = await mount()
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  expect(screen.getByText(filename)).toBeTruthy()
  expect(screen.getByText(fileText, { normalizer: value => value }).textContent).toBe(fileText)
  expect(screen.queryByRole('link')).toBeNull()
  expect(prompt().value).toBe('From the Host')
  expect(button('Apply import').disabled).toBe(false)
  expect(mutate).not.toHaveBeenCalled()
  fireEvent.click(button('Cancel'))
  expect(screen.queryByText(filename)).toBeNull()
  expect(prompt().value).toBe('From the Host')
  expect(mutate).not.toHaveBeenCalled()
})

it('saves both the imported prompt and the previous accepted text in one confirmed revision', async () => {
  desktopPicker().mockResolvedValue(selected)
  const previous = '  before\n导入  '
  const { mutate } = await mount(Promise.resolve(documentWith(previous, 7)))
  const pending = Promise.withResolvers<{ ok: true; value: ReturnType<typeof section> }>()
  mutate.mockReturnValueOnce(pending.promise)
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  fireEvent.click(button('Apply import'))
  await waitFor(() => { expect(mutate).toHaveBeenCalledOnce() })
  expect(mutate).toHaveBeenCalledWith('ui-conversation', [
    { op: 'set', path: ['userPrompt'], value: fileText },
    { op: 'set', path: ['userPromptBackup'], value: { text: previous } },
  ], 7)
  expect(prompt().value).toBe(previous)
  expect(button('Apply import').disabled).toBe(true)
  await act(async () => { pending.resolve({ ok: true, value: section('Host reply', 8, previous) }) })
  expect(prompt().value).toBe('Host reply')
  expect(screen.queryByRole('button', { name: 'Apply import' })).toBeNull()
})

it.each(['  saved\n上一份  ', ''])('offers the Host backup %j on reopen and removes it only on confirmed restore', async (backup) => {
  desktopPicker()
  const { row, mutate } = await mount(Promise.resolve(documentWith('Current', 9, true, backup)))
  fireEvent.click(button('Restore previous'))
  const preview = screen.getByRole('region', { name: 'Restore previous' })
  expect(preview.textContent).toContain(backup || 'Empty prompt')
  expect(prompt().value).toBe('Current')
  fireEvent.click(button('Cancel'))
  expect(mutate).not.toHaveBeenCalled()
  row.update({}, { only: 'composer-enter' })
  row.update({}, { only: 'user-prompt' })
  fireEvent.click(button('Restore previous'))
  mutate.mockResolvedValueOnce({ ok: true, value: section(backup, 10) })
  await act(async () => { fireEvent.click(button('Confirm restore')) })
  expect(mutate).toHaveBeenCalledExactlyOnceWith('ui-conversation', [
    { op: 'set', path: ['userPrompt'], value: backup },
    { op: 'unset', path: ['userPromptBackup'] },
  ], 9)
  expect(prompt().value).toBe(backup)
  expect(screen.queryByRole('button', { name: 'Restore previous' })).toBeNull()
})

it('keeps file actions disabled while a manual draft needs saving', async () => {
  const pick = desktopPicker()
  const { mutate } = await mount(Promise.resolve(documentWith('Original', 1, true, 'Backup')))
  fireEvent.change(prompt(), { target: { value: 'Manual draft' } })
  expect(button('Import instruction file').disabled).toBe(true)
  expect(button('Restore previous').disabled).toBe(true)
  expect(screen.getByRole('status').textContent).toMatch(/unsaved/i)
  fireEvent.click(button('Import instruction file'))
  fireEvent.click(button('Restore previous'))
  expect(pick).not.toHaveBeenCalled()
  expect(mutate).not.toHaveBeenCalled()
  expect(prompt().value).toBe('Manual draft')
  mutate.mockResolvedValueOnce({ ok: true, value: section('Manual draft', 2, 'Backup') })
  await act(async () => { fireEvent.click(button('Save')) })
  expect(mutate).toHaveBeenCalledExactlyOnceWith('ui-conversation', [{ op: 'set', path: ['userPrompt'], value: 'Manual draft' }], 1)
  expect(button('Restore previous').disabled).toBe(false)
})

it('serializes native picks and keeps the editor read-only until its preview is dismissed', async () => {
  const pending = Promise.withResolvers<typeof selected>()
  const pick = desktopPicker().mockReturnValue(pending.promise)
  const { mutate } = await mount()
  fireEvent.click(button('Import instruction file'))
  expect(button('Import instruction file').disabled).toBe(true)
  fireEvent.click(button('Import instruction file'))
  expect(pick).toHaveBeenCalledOnce()
  expect(prompt().readOnly).toBe(true)
  await act(async () => { pending.resolve(selected) })
  expect(prompt().readOnly).toBe(true)
  fireEvent.click(button('Cancel'))
  expect(prompt().readOnly).toBe(false)
  expect(mutate).not.toHaveBeenCalled()
})

it.each([
  ['invalid-file', /Markdown.*ZIP/i],
  ['too-large', /smaller/i],
  ['unavailable', /could not open/i],
  ['reject', /could not open/i],
] as const)('reports %s without changing the prompt and lets the user choose again', async (failure, message) => {
  const pick = desktopPicker()
  if (failure === 'reject') pick.mockRejectedValueOnce(new Error('private native diagnostic'))
  else pick.mockResolvedValueOnce({ kind: 'error', code: failure })
  pick.mockResolvedValueOnce(selected)
  const { mutate } = await mount()
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  expect(screen.getByRole('status').textContent).toMatch(message)
  expect(screen.queryByText(/private native diagnostic/)).toBeNull()
  expect(prompt().value).toBe('From the Host')
  expect(screen.queryByRole('button', { name: 'Apply import' })).toBeNull()
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  expect(screen.getByText(filename)).toBeTruthy()
  expect(screen.getByRole('status').textContent).not.toMatch(message)
  expect(mutate).not.toHaveBeenCalled()
})

it('rejects a delayed file result after a namespace update and lets a fresh selection use the new revision', async () => {
  const pending = Promise.withResolvers<typeof selected>()
  desktopPicker().mockReturnValueOnce(pending.promise).mockResolvedValue(selected)
  const { runtime, describe, mutate } = await mount()
  fireEvent.click(button('Import instruction file'))
  describe.mockResolvedValue(documentWith('Edited elsewhere', 2))
  await act(async () => { runtime.remote.emit('settings/document-updated', ['ui-conversation', 2]) })
  await act(async () => { pending.resolve(selected) })
  expect(prompt().value).toBe('Edited elsewhere')
  expect(screen.getByRole('status').textContent).toMatch(/changed/i)
  expect(screen.queryByRole('button', { name: 'Apply import' })).toBeNull()
  expect(mutate).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  mutate.mockResolvedValueOnce({ ok: true, value: section(fileText, 3, 'Edited elsewhere') })
  await act(async () => { fireEvent.click(button('Apply import')) })
  expect(mutate).toHaveBeenCalledExactlyOnceWith('ui-conversation', [
    { op: 'set', path: ['userPrompt'], value: fileText },
    { op: 'set', path: ['userPromptBackup'], value: { text: 'Edited elsewhere' } },
  ], 2)
})

it('withdraws a restore preview on a profile reset even if the next profile has the same revision', async () => {
  const replacement = Promise.withResolvers<ReturnType<typeof documentWith>>()
  desktopPicker()
  const { runtime, describe, mutate } = await mount(Promise.resolve(documentWith('First profile', 1, true, 'First backup')))
  fireEvent.click(button('Restore previous'))
  expect(screen.getByText('First backup')).toBeTruthy()
  describe.mockReturnValueOnce(replacement.promise)
  await act(async () => { runtime.ctx.emit('connection/reset') })
  expect(screen.queryByRole('button', { name: 'Confirm restore' })).toBeNull()
  expect(button('Import instruction file').disabled).toBe(true)
  await act(async () => { replacement.resolve(documentWith('Second profile', 1, true, 'Second backup')) })
  expect(prompt().value).toBe('Second profile')
  expect(screen.queryByText('First backup')).toBeNull()
  expect(screen.getByRole('status').textContent).toMatch(/changed/i)
  fireEvent.click(button('Restore previous'))
  expect(screen.getByText('Second backup')).toBeTruthy()
  expect(mutate).not.toHaveBeenCalled()
})

it.each(['import', 'restore'] as const)('retains the %s preview after a refused write and lets the user retry', async (operation) => {
  desktopPicker().mockResolvedValue(selected)
  const { mutate } = await mount(Promise.resolve(documentWith('Current', 1, true, 'Backup')))
  const importing = operation === 'import'
  const confirm = importing ? 'Apply import' : 'Confirm restore'
  await act(async () => { fireEvent.click(button(importing ? 'Import instruction file' : 'Restore previous')) })
  if (importing) mutate.mockRejectedValueOnce(new Error('Connection lost'))
  else mutate.mockResolvedValueOnce({ ok: false, error: { message: 'Refused' } })
  await act(async () => { fireEvent.click(button(confirm)) })
  expect(screen.getByText(/could not save.*try again/i)).toBeTruthy()
  expect(prompt().value).toBe('Current')
  expect(button(confirm).disabled).toBe(false)
  mutate.mockResolvedValueOnce({ ok: true, value: importing ? section(fileText, 2, 'Current') : section('Backup', 2) })
  await act(async () => { fireEvent.click(button(confirm)) })
  expect(mutate).toHaveBeenCalledTimes(2)
  expect(mutate.mock.calls[1]).toEqual(mutate.mock.calls[0])
  expect(prompt().value).toBe(importing ? fileText : 'Backup')
})

it('requires a fresh review after a confirmation conflicts with another client', async () => {
  desktopPicker().mockResolvedValue(selected)
  const { mutate, describe } = await mount()
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  mutate.mockResolvedValueOnce({ ok: false, error: { message: 'Conflict' } })
  describe.mockResolvedValue(documentWith('Revised on the Host', 2))
  await act(async () => { fireEvent.click(button('Apply import')) })
  expect(prompt().value).toBe('Revised on the Host')
  expect(screen.queryByRole('button', { name: 'Apply import' })).toBeNull()
  expect(screen.getByRole('status').textContent).toMatch(/changed/i)
  expect(mutate).toHaveBeenCalledTimes(1)
})

it.each([undefined, {}, { promptFiles: {} }])('renders the existing manual editor without a native picker', async (bridge) => {
  vi.stubGlobal('dshDesktop', bridge)
  onTestFinished(() => { vi.unstubAllGlobals() })
  await mount(Promise.resolve(documentWith('From this profile', 1, true, 'Backup')))
  expect(prompt().value).toBe('From this profile')
  expect(screen.queryByRole('button', { name: 'Import instruction file' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Restore previous' })).toBeNull()
  fireEvent.change(prompt(), { target: { value: 'Edited on the web' } })
  expect(button('Save').disabled).toBe(false)
  expect(screen.getByRole('status').textContent).toBe('')
})

it('localizes both confirmations and keeps a read-only profile from selecting files', async () => {
  const pick = desktopPicker().mockResolvedValue(selected)
  const { runtime, describe, mutate } = await mount(Promise.resolve(documentWith('当前', 1, false, '旧值')))
  act(() => { runtime.ctx.locale.setLocale('zh') })
  expect(button('导入指令文件').disabled).toBe(true)
  fireEvent.click(button('导入指令文件'))
  expect(button('恢复上一份').disabled).toBe(true)
  expect(pick).not.toHaveBeenCalled()
  describe.mockResolvedValue(documentWith('当前', 1, true, '旧值'))
  await act(async () => { runtime.ctx.emit('connection/reset') })
  await act(async () => { fireEvent.click(button('导入指令文件')) })
  expect(button('应用导入').disabled).toBe(false)
  fireEvent.click(button('取消'))
  fireEvent.click(button('恢复上一份'))
  expect(button('确认恢复').disabled).toBe(false)
  expect(screen.getByText('旧值')).toBeTruthy()
  expect(mutate).not.toHaveBeenCalled()
})

it('shows how to recover if the replacement profile cannot be read', async () => {
  desktopPicker().mockResolvedValue(selected)
  const { runtime, describe, mutate } = await mount()
  await act(async () => { fireEvent.click(button('Import instruction file')) })
  describe.mockRejectedValueOnce(new Error('offline'))
  await act(async () => { runtime.ctx.emit('connection/reset') })
  expect(screen.getByRole('status').textContent).toMatch(/reconnect/i)
  expect(button('Import instruction file').disabled).toBe(true)
  expect(screen.queryByRole('button', { name: 'Apply import' })).toBeNull()
  describe.mockResolvedValue(documentWith('Another profile', 1))
  await act(async () => { runtime.ctx.emit('connection/reset') })
  expect(prompt().value).toBe('Another profile')
  expect(button('Import instruction file').disabled).toBe(false)
  expect(mutate).not.toHaveBeenCalled()
})
