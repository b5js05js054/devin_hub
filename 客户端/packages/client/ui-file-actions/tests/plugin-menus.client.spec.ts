// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { MenuRegistry } from '@deepseek-ai/dsh-client-ui-context-menu/src/client/registry.ts'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as FileActions from '../src/client/index.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
let ctx: Context | undefined
afterEach(async () => { await ctx?.fiber.dispose(); ctx = undefined; vi.unstubAllGlobals() })
it('registers image and file actions through authorized reads and withdraws them on unload', async () => {
  ctx = new Context()
  const registry = new MenuRegistry(() => { })
  ctx.provide('contextMenus', { register: registry.register.bind(registry), notify: vi.fn() } as never)
  ctx.provide('locale', new LocaleRuntime(ctx))
  const readBytes = vi.fn(async () => ({ ok: true, value: { data: new Uint8Array([0, 255]) } }))
  ctx.provide('remote', { workspaceFiles: { readBytes } } as never)
  ctx.provide('remote.workspaceFiles', { readBytes } as never)
  const save = vi.fn(async () => ({ status: 'saved', path: '/downloads/file.png' }))
  vi.stubGlobal('dshDesktop', { protocolVersion: 1, fileActions: { save, reveal: vi.fn(async () => { }) } })
  const fiber = ctx.plugin(FileActions)
  await fiber.await()
  const menu = registry.resolve({ kind: 'image', value: { sessionId: 'source' as SessionId, path: 'photo.png', url: '', mediaType: 'image/png' } })
  await menu.ready
  expect(menu.source.getSnapshot().map(row => row.label)).toEqual(['Copy image', 'Download original', 'Save original as…'])
  menu.select(menu.source.getSnapshot()[2]!.id)
  await vi.waitFor(() => { expect(save).toHaveBeenCalled() })
  expect(readBytes).toHaveBeenCalledWith('source', 'photo.png', {}, expect.any(AbortSignal))
  await fiber.dispose()
  expect(registry.registeredKinds.getSnapshot()).toEqual([])
})
