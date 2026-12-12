// @vitest-environment jsdom
/** Real renderer consumption of page media-query and device facts. */
import { act, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import UiResponsiveService from '../src/client/index.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'responsive.test': { kind: 'single'; scope: 'root'; owner: { query: string } }
  }
}

function Probe({ query, useMediaQuery, useMobile }: PropsRuntime<'responsive.test'>) {
  return <output>{useMediaQuery(query) ? 'narrow' : 'wide'}/{useMobile() ? 'mobile' : 'desktop'}</output>
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('reacts to media changes, distinguishes an iPad from a narrow desktop, and releases listeners', async () => {
  const listeners = new Set<() => void>()
  let matches = false
  const matchMedia = vi.fn(() => ({
    get matches() { return matches },
    addEventListener: (_type: string, listener: () => void) => { listeners.add(listener) },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener) },
  }))
  vi.stubGlobal('matchMedia', matchMedia)
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', platform: 'MacIntel', maxTouchPoints: 5 })
  const runtime = await SlotTestRuntime.create()
  try {
    await runtime.declare({ 'responsive.test': { kind: 'single', scope: 'root' } })
    const fiber = await runtime.mount(UiResponsiveService)
    const unregister = runtime.slots.register({ name: 'responsive.test' }, Probe)
    const view = runtime.renderSlot('responsive.test', { query: '(max-width: 640px)' })
    expect(view.container.textContent).toBe('wide/mobile')
    act(() => { matches = true; for (const notify of [...listeners]) notify() })
    expect(view.container.textContent).toBe('narrow/mobile')
    expect(matchMedia).toHaveBeenCalledOnce()
    unregister()
    await runtime.flush()
    expect(listeners.size).toBe(0)
    await fiber.dispose()
    expect(runtime.ctx.get('uiResponsive')).toBeUndefined()
  } finally { await runtime.dispose() }
})
