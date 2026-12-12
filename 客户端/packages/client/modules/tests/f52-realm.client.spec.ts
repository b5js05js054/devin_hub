// @vitest-environment jsdom
/** Explicit script placement uses single-package URLs, never a main-page combo or an implicit fallback. */
import { Context } from '@deepseek-ai/cordis'
import * as Registry from '@deepseek-ai/dsh-client-script-realm/client'
import * as IFrame from '@deepseek-ai/dsh-client-script-realm-iframe/client'
import { runInNewContext } from 'node:vm'
import { getStaticModules } from '@deepseek-ai/dsh-client-web/src/seed.ts'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as Modules from '../src/client/index.ts'
import { bootClient } from '@deepseek-ai/dsh-client-web/src/boot-client.ts'
import { parseBootManifest } from '../src/client/manifest.ts'

it('keeps explicitly script-isolated rows out of main-page initial batches', () => {
  const manifest = parseBootManifest({
    rev: 'isolated',
    entries: [{ id: '@fixture/isolated', url: '/plugins/??@fixture/isolated/client.js&rev=r1', rev: 'r1', isolation: 'script' }],
    batches: [],
  })
  expect(manifest.modules[0]?.initialUrl).toBe('/plugins/??@fixture/isolated/client.js&rev=r1')
})

it('refuses script-isolated package execution without an active realm provider instead of falling back to the page', async () => {
  const target: Modules.ClientModuleLoaderTarget = {
    mode: 'queue', pendingQueue: [], load: () => {},
    create: options => Modules.createClientModuleSystem(target, { id: 'bootstrap', exports: {} }, options),
  }
  const pageExecution = vi.fn(async () => { target.load({ id: '@fixture/isolated', factory: () => ({ apply() {} }) }) })
  const modules = target.create({
    boot: { rev: 'isolated', entries: [{ id: '@fixture/isolated', url: '/plugins/??@fixture/isolated/client.js&rev=r1', rev: 'r1', isolation: 'script' }], batches: [] },
    staticModules: {}, loadBundle: pageExecution,
  })
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const error = vi.spyOn(ctx.logger, 'error').mockImplementation(() => {})
  onTestFinished(() => { error.mockRestore() })
  await expect(bootClient({ ctx, modules, manifest: modules.manifest })).rejects.toThrow('script isolation needs')
  expect(pageExecution).not.toHaveBeenCalled()
})

it('runs an explicit package and its HMR successor in one iframe then drains frame and DOM on removal', async () => {
  const registryId = '@deepseek-ai/dsh-client-script-realm'
  const providerId = '@deepseek-ai/dsh-client-script-realm-iframe'
  const moduleId = '@deepseek-ai/dsh-client-modules'
  const isolatedId = '@fixture/isolated'
  const target: Modules.ClientModuleLoaderTarget = {
    mode: 'queue', pendingQueue: [], load: () => {},
    create: options => Modules.createClientModuleSystem(target, { id: moduleId, exports: Modules }, options),
  }
  const frames: HTMLIFrameElement[] = []
  const append = document.body.append.bind(document.body)
  const hook = vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
    append(...nodes)
    for (const node of nodes) {
      if (!(node instanceof HTMLIFrameElement)) continue
      frames.push(node)
      const frameDocument = node.contentDocument!
      const frameWindow = frameDocument.defaultView!
      const appendScript = frameDocument.head.append.bind(frameDocument.head)
      vi.spyOn(frameDocument.head, 'append').mockImplementation((...scripts) => {
        appendScript(...scripts)
        for (const script of scripts) {
          if (typeof script === 'string' || script.nodeName !== 'SCRIPT') continue
          const rev = new URL((script as HTMLScriptElement).src).searchParams.get('rev')
          runInNewContext(`window.__realmRuns = (window.__realmRuns || 0) + 1; window.__ModuleLoader__.load({ id: ${JSON.stringify(isolatedId)}, factory: () => ({ apply(ctx) { const el = window.parent.document.createElement('output'); el.dataset.f52Realm = 'live'; el.textContent = ${JSON.stringify('revision:')} + ${JSON.stringify(rev)}; window.parent.document.body.append(el); ctx.effect(() => () => el.remove()); } }) });`, { window: frameWindow })
          script.dispatchEvent(new frameWindow.Event('load'))
        }
      })
    }
  })
  onTestFinished(() => { hook.mockRestore(); vi.restoreAllMocks(); document.body.replaceChildren() })
  const entries: Modules.WebBootEntry[] = [moduleId, registryId, providerId].map(id => ({ id, rev: 'r0', url: `/plugins/??${id}/client.js&rev=r0` }))
  entries.push({ id: isolatedId, rev: 'r1', url: `/plugins/??${isolatedId}/client.js&rev=r1`, isolation: 'script' })
  const graph = { rev: 'g1', entries, batches: [{ phase: 'application' as const, url: '/infrastructure', rev: 'r0', entries: [moduleId, registryId, providerId] }] }
  const modules = target.create({ boot: graph, staticModules: { ...getStaticModules(), [registryId]: Registry, [providerId]: IFrame },
    loadBundle: async () => { throw new Error('isolated script escaped to the main page') } })
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await bootClient({ ctx, modules, manifest: modules.manifest })
  expect(frames).toHaveLength(1)
  expect(document.querySelector('[data-f52-realm=live]')?.textContent).toBe('revision:r1')
  await modules.entries.reload(isolatedId, 'r2')
  expect(frames).toHaveLength(1)
  expect(document.querySelectorAll('[data-f52-realm=live]')).toHaveLength(1)
  expect(document.querySelector('[data-f52-realm=live]')?.textContent).toBe('revision:r2')
  await modules.entries.sync({ ...graph, rev: 'removed', entries: entries.filter(row => row.id !== isolatedId) })
  expect(frames[0]!.isConnected).toBe(false)
  expect(document.querySelector('[data-f52-realm=live]')).toBeNull()
  await ctx.fiber.dispose()
  expect(document.querySelector('iframe[data-realm]')).toBeNull()
})
