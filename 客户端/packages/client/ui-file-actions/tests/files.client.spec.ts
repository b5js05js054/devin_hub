// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserFileActions } from '../src/client/files.ts'
import type { DesktopFileActions } from '../src/types.ts'
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
it('saves freshly authorized exact bytes through the native picker without fetching a renderer path', async () => {
  const saves: unknown[] = []
  const desktop: DesktopFileActions = { save: async request => { saves.push(request); return { status: 'saved', path: '/downloads/photo.png' } }, reveal: async () => { } }
  const actions = new BrowserFileActions(desktop)
  const original = new Uint8Array([137, 80, 78, 71, 0, 255])
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const result = await actions.save({ url: 'file:///must-not-read', name: 'photo.png', mediaType: 'image/png', read: async () => new Blob([original], { type: 'image/png' }) }, 'saveAs')
  expect(result).toEqual({ status: 'saved', path: '/downloads/photo.png' })
  expect(saves).toEqual([{ bytes: original, name: 'photo.png', mediaType: 'image/png', mode: 'saveAs' }])
  expect(fetcher).not.toHaveBeenCalled()
  await actions.save({ url: '', name: 'notes.md', read: async () => new Blob(['original'], { type: 'application/octet-stream' }) }, 'download')
  expect(saves[1]).toMatchObject({ name: 'notes.md' })
  actions.dispose()
})
