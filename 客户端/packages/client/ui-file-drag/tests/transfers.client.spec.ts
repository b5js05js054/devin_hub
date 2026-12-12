// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { FileTransfers } from '../src/client/transfers.ts'
import type { DesktopFileDrag, FileDragHandle } from '@deepseek-ai/dsh-util-file-drag'
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
it('prepares native exact bytes without adding filesystem paths or replacing a same-page token', async () => {
  const native: DesktopFileDrag = { prepare: vi.fn(async () => 'handle' as FileDragHandle), start: vi.fn(async () => true), release: vi.fn(), cancel: vi.fn() }
  const failures = vi.fn()
  const transfers = new FileTransfers(native, failures)
  const prepared = await transfers.prepare({ read: async () => new Blob([new Uint8Array([0, 255, 1])], { type: 'image/png' }), name: 'photo.png', mediaType: 'image/png' }, new AbortController().signal)
  expect(native.prepare).toHaveBeenCalledWith({ kind: 'bytes', name: 'photo.png', mediaType: 'image/png', bytes: new Uint8Array([0, 255, 1]) }, expect.any(String))
  const dataTransfer = { setData: vi.fn() }
  expect(prepared.start(dataTransfer as never, document.createElement('button'))).toBe(false)
  expect(dataTransfer.setData).not.toHaveBeenCalled()
  await Promise.resolve(); expect(native.start).toHaveBeenCalledWith('handle')
  prepared.release(); await Promise.resolve()
  expect(native.release).toHaveBeenCalledWith('handle')
  expect(failures).not.toHaveBeenCalled()
  transfers.dispose()
})
