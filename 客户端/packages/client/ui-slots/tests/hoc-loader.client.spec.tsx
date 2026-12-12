// @vitest-environment jsdom
/** Real cordis.yml loading, typed owner/inject/children props, and contribution fiber disposal. */
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import { act, fireEvent, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import * as Frame from './fixtures/hoc-loader/frame.tsx'
import * as Layer from './fixtures/hoc-loader/layer.tsx'

it('loads an external Hoc layer before its declaration, updates its props, and removes it on fiber disposal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ui-slots-hoc-loader-'))
  const ctx = new Context()
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  try {
    // Include persists disabled rows on fiber disposal; keep its writable config test-local.
    const configPath = join(directory, 'cordis.yml')
    await copyFile(resolve(import.meta.dirname, 'fixtures/hoc-loader/cordis.yml'), configPath)
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    ctx.loader.builtins.renderer = Renderer
    ctx.loader.builtins['hoc-frame'] = Frame
    ctx.loader.builtins['hoc-layer'] = Layer
    await ctx.loader.create({ name: 'cordis:include', config: {
      path: pathToFileURL(configPath).href,
    } })
    await ctx.loader.await()
    await act(async () => { unmount = ctx.uiRenderer.mount(container) })
    const view = within(container)
    expect(view.getByRole('article', { name: 'Loaded layer: first' }).querySelector('code')?.textContent).toBe('first')
    fireEvent.click(view.getByRole('button', { name: 'Update content' }))
    expect(view.getByRole('article', { name: 'Loaded layer: second' }).querySelector('code')?.textContent).toBe('second')

    const layer = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:hoc-layer')
    if (layer?.fiber === undefined) throw new Error('Hoc contribution did not activate through Loader')
    const layerFiber = layer.fiber
    await act(async () => { await layerFiber.dispose() })
    expect(view.queryByRole('article')).toBeNull()
    expect(view.getByText('second').tagName).toBe('CODE')
    expect(ctx.slots.entries('hoc.loader.body')).toEqual([])
    expect(ctx.slots.spec('hoc.loader.body')).toEqual({ kind: 'hoc', scope: 'root' })

    const frame = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:hoc-frame')
    if (frame?.fiber === undefined) throw new Error('Hoc declaration owner did not activate through Loader')
    const frameFiber = frame.fiber
    // The root requires its scope adapter and root registration until React unmounts.
    await act(async () => { unmount?.(); unmount = undefined })
    await frameFiber.dispose()
    expect(ctx.slots.spec('hoc.loader.body')).toBeUndefined()
    expect(view.queryByRole('main')).toBeNull()
  } finally {
    try {
      await act(async () => { unmount?.(); await ctx.fiber.dispose() })
    } finally {
      container.remove()
      // This is the private directory acquired by this test's mkdtemp call.
      await rm(directory, { recursive: true, force: true })
    }
  }
}, 60_000)
