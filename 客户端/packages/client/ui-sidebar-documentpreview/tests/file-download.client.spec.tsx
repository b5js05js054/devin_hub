// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { TextPreview } from '../src/client/TextPreview.tsx'
import { ABSOLUTE_PATH, FILE, harness, page, settle } from './fixtures.client.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const DOWNLOAD_URL = 'blob:https://preview.invalid/source'

function browserDownloads() {
  const downloads: Array<{ name: string; href: string }> = []
  const blobs: Blob[] = []
  const revoke = vi.fn()
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: (blob: Blob) => { blobs.push(blob); return DOWNLOAD_URL },
    revokeObjectURL: revoke,
  }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.href })
  })
  return { downloads, blobs, revoke }
}

function complete(data = new Uint8Array([0, 255])) {
  return { ok: true as const, value: {
    absolutePath: ABSOLUTE_PATH, version: 'v1', offset: 0, data, bytes: data.length, eof: true,
  } }
}

it('downloads the complete source under its original filename while the preview holds a partial text page', async () => {
  const h = harness({ 1: page(1, ['first line'], false) })
  const source = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0x62, 0x0d, 0x0a])
  h.bytes.mockResolvedValue(complete(source))
  const { downloads, blobs, revoke } = browserDownloads()
  const view = render(<TextPreview {...h.props()} />)
  await settle()

  fireEvent.click(view.getByRole('button', { name: 'downloadOriginal' }))
  await settle()

  expect(h.bytes).toHaveBeenCalledExactlyOnceWith(FILE, expect.any(AbortSignal))
  expect(downloads).toEqual([{ name: 'notes.md', href: DOWNLOAD_URL }])
  const [blob] = blobs
  expect(blob).toBeDefined()
  if (blob === undefined) throw new Error('Download did not supply a Blob')
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => { resolve(reader.result as ArrayBuffer) }
    reader.onerror = () => { reject(reader.error ?? new Error('Downloaded bytes could not be read')) }
    reader.readAsArrayBuffer(blob)
  })
  expect([...new Uint8Array(buffer)]).toEqual([239, 187, 191, 97, 13, 10, 98, 13, 10])
  expect(view.container.textContent).toContain('first line')
  expect(view.getByRole('button', { name: 'loadMore' })).toBeDefined()
  expect(view.getByRole('alert').textContent).toBe('downloadRequested')
  await waitFor(() => { expect(revoke).toHaveBeenCalledExactlyOnceWith(DOWNLOAD_URL) })
})

it('reports a fresh read refusal without downloading the retained preview', async () => {
  const h = harness({ 1: page(1, ['retained text'], true) })
  h.bytes.mockResolvedValue({ ok: false, error: new RemoteError('workspace-file/outside-workspace', 'Read refused', { path: FILE.path }) })
  const { blobs } = browserDownloads()
  const view = render(<TextPreview {...h.props()} />)
  await settle()

  fireEvent.click(view.getByRole('button', { name: 'downloadOriginal' }))
  await settle()

  expect(blobs).toEqual([])
  expect(view.getByRole('alert').textContent).toBe('downloadFailed')
  expect(view.container.textContent).toContain('retained text')
})

it.each(['close', 'hide'] as const)('ignores a late original read after the user chooses to %s the tab', async (action) => {
  const h = harness({ 1: page(1, ['first tab'], true) })
  const { downloads } = browserDownloads()
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof h.bytes>>>()
  h.bytes.mockReturnValue(pending.promise)
  const props = h.props()
  const view = render(<TextPreview {...props} />)
  await settle()
  const button = view.getByRole('button', { name: 'downloadOriginal' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(h.bytes).toHaveBeenCalledTimes(1)
  const signal = h.bytes.mock.calls[0]![1]

  if (action === 'close') {
    act(() => { h.controller.abort() })
    view.unmount()
  } else {
    const info = props.useTabInfo()
    view.rerender(<TextPreview {...props} useTabInfo={() => ({ ...info, tab: { ...info.tab, visible: false } })} />)
  }
  expect(signal.aborted).toBe(true)
  pending.resolve(complete())
  await settle()

  expect(downloads).toEqual([])
  expect(view.queryByRole('alert')).toBeNull()
})
