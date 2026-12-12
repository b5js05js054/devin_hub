// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { TextPreview, type TextPreviewProps } from '../src/client/TextPreview.tsx'
import { harness, page, FILE } from './fixtures.client.ts'

afterEach(cleanup)
it('passes the addressed original reader into the shared native save service', async () => {
  const h = harness({ 1: page(1, ['content'], true) })
  h.bytes.mockResolvedValue({ ok: true, value: {
    data: new Uint8Array([0, 255]), version: 'v1', bytes: 2, eof: true, offset: 0, absolutePath: '/notes.md',
  } })
  const save = vi.fn<NonNullable<TextPreviewProps['saveOriginal']>>(async (source, _mode, signal) => {
    if (source.read === undefined || signal === undefined) throw new Error('expected an addressed reader and caller signal')
    expect((await source.read(signal)).size).toBe(2)
    return { status: 'saved', path: '/downloads/notes.md' }
  })
  const view = render(<TextPreview {...h.props()} saveOriginal={save} />)
  fireEvent.click(view.getByRole('button', { name: 'downloadOriginal' }))
  await vi.waitFor(() => { expect(save).toHaveBeenCalled() })
  expect(h.bytes).toHaveBeenCalledWith(FILE, expect.any(AbortSignal))
})
