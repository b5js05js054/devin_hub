// @vitest-environment jsdom
/** Source-plane Loader composition with real menu, file, drag and slot owners. */
import { Context } from '@deepseek-ai/cordis'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import * as Menus from '@deepseek-ai/dsh-client-ui-context-menu/client'
import * as Drag from '@deepseek-ai/dsh-client-ui-file-drag/client'
import * as Actions from '../src/client/index.ts'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
let ctx: Context | undefined
afterEach(async () => { await ctx?.fiber.dispose(); vi.unstubAllGlobals() })
it('loads original-file providers from cordis.yml and executes a clicked file save through authorized bytes', async () => {
  ctx = new Context()
  const configPath = resolve('packages/client/ui-file-actions/tests/fixtures/cordis.yml')
  ctx.baseUrl = pathToFileURL(resolve('packages/client/ui-file-actions/tests/fixtures')).href + '/'
  const saved: Uint8Array[] = []
  const readBytes = vi.fn(async () => ({ ok: true as const, value: { data: new Uint8Array([0, 255, 128]), absolutePath: '/original.bin', bytes: 3, eof: true, offset: 0, version: 'v1' } }))
  vi.stubGlobal('dshDesktop', { protocolVersion: 1, fileActions: { save: async (request: { bytes: Uint8Array }) => { saved.push(request.bytes); return { status: 'saved', path: '/download/original.bin' } }, reveal: async () => { } } })
  const external = {
    apply: (scope: Context) => {
      scope.provide('locale', new LocaleRuntime(scope))
      scope.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
      scope.provide('remote', { workspaceFiles: { readBytes } } as never)
      scope.provide('remote.workspaceFiles', { readBytes } as never)
    }
  }
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, slots: SlotRegistry, external, menus: Menus, actions: Actions, drag: Drag })
  const errors: unknown[] = []
  ctx.logger.exporter({ export(message) { if (message.type === 'error') errors.push(message) } })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect(errors).toEqual([])
  expect(ctx.get('slots')).toBeDefined()
  expect(ctx.get('locale')).toBeDefined()
  expect(ctx.get('contextMenus')).toBeDefined()
  expect(ctx.get('fileDrag')).toBeDefined()
  const menu = ctx.contextMenus.resolve({ kind: 'file', value: { sessionId: 'clicked' as SessionId, path: 'original.bin' } })
  await menu.ready
  expect(menu.source.getSnapshot().map(item => item.label)).toEqual(['Download original', 'Save original as…'])
  menu.select(menu.source.getSnapshot()[1]!.id)
  await vi.waitFor(() => { expect(saved.map(bytes => [...bytes])).toEqual([[0, 255, 128]]) })
  expect(readBytes).toHaveBeenCalledWith('clicked', 'original.bin', {}, expect.any(AbortSignal))
  const service = ctx.contextMenus
  await ctx.fiber.dispose(); ctx = undefined
  expect(() => service.resolve({ kind: 'file', value: { sessionId: 'clicked' as SessionId, path: 'original.bin' } })).toThrow('disposed')
})
