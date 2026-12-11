// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { DebugGrant, LocalDebugCard } from '@deepseek-ai/dsh-browser-use'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit'
import type { BrowserBodyProps } from '../src/client/view/BrowserBody.tsx'
import { LocalDebugPanel } from '../src/client/view/LocalDebugPanel.tsx'
import { en, zh } from '../src/client/locales.ts'

const TAB = 'local-debug-tab' as TabId
const URL = 'http://127.0.0.1:3000/'
const GRANT = 'local-debug-grant' as DebugGrant

function evidence(): LocalDebugCard {
  return {
    grant: GRANT, origin: 'http://127.0.0.1:3000',
    capabilities: { console: true, errors: true, network: true, screenshot: true,
      performance: false, sourceMap: false, breakpoints: false, pause: false },
    events: [], scripts: [], breakpoint: null, paused: null,
  }
}

function translate(dictionary: Readonly<Record<string, string>>): BrowserBodyProps['t'] {
  return (key, params) => {
    const template = dictionary[key] ?? key
    return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name]))
  }
}

afterEach(cleanup)

describe('LocalDebugPanel', () => {
  it.each([
    { dictionary: zh, notice: '调试授权不等于 Agent 接管；此面板的证据不会发送给 Agent。' },
    { dictionary: en, notice: 'Debugging consent does not give the Agent control; evidence in this panel is not sent to the Agent.' },
  ])('distinguishes local debugging consent from Agent control ($notice)', async ({ dictionary, notice }) => {
    // The injected callback is the Desktop IPC boundary; the panel and its controls stay real.
    const debug = vi.fn<BrowserBodyProps['debug']>(async () => ({ ok: true, card: evidence() }))
    const view = render(<LocalDebugPanel tabId={TAB} url={URL} supported t={translate(dictionary)} debug={debug} />)
    expect(view.getByText(notice)).toBeDefined()
    expect(debug).not.toHaveBeenCalled()

    fireEvent.click(view.getByRole('button', { name: dictionary['debug.attach'] }))
    await waitFor(() => { expect(view.getByRole('button', { name: dictionary['debug.detach'] })).toBeDefined() })
    expect(debug).toHaveBeenCalledExactlyOnceWith(TAB, { action: 'attach', expectedUrl: URL, ownProject: true })
    expect(view.getByText(notice)).toBeDefined()
  })
  it.each([
    { dictionary: zh, afterEvent: 7, caption: '历史截图（非实时，未发送给 Agent） · 在事件 7 之后开始截图' },
    { dictionary: zh, afterEvent: 0, caption: '历史截图（非实时，未发送给 Agent） · 在首条事件前开始截图' },
    { dictionary: en, afterEvent: 7, caption: 'Historical screenshot (not live, not sent to the Agent) · Capture started after event 7' },
    { dictionary: en, afterEvent: 0, caption: 'Historical screenshot (not live, not sent to the Agent) · Capture started before the first event' },
  ])('labels a manually captured image as historical ($caption)', async ({ dictionary, afterEvent, caption }) => {
    const debug = vi.fn<BrowserBodyProps['debug']>(async (_tab, request) => ({
      ok: true, card: request.action === 'screenshot'
        ? { ...evidence(), screenshot: { dataUrl: 'data:image/jpeg;base64,aA==', afterEvent } }
        : evidence(),
    }))
    const view = render(<LocalDebugPanel tabId={TAB} url={URL} supported t={translate(dictionary)} debug={debug} />)
    fireEvent.click(view.getByRole('button', { name: dictionary['debug.attach'] }))
    await waitFor(() => { expect(view.getByRole('button', { name: dictionary['debug.capture'] })).toBeDefined() })
    expect(view.queryByRole('img')).toBeNull()
    expect(debug).toHaveBeenCalledTimes(1)

    fireEvent.click(view.getByRole('button', { name: dictionary['debug.capture'] }))
    await waitFor(() => { expect(view.getByRole('img')).toBeDefined() })
    expect(view.getByRole('img').closest('figure')?.querySelector('figcaption')).toHaveProperty('textContent', caption)
    expect(debug).toHaveBeenNthCalledWith(2, TAB, { action: 'screenshot', grant: GRANT })
    view.unmount()
    expect(debug).toHaveBeenLastCalledWith(TAB, { action: 'detach', grant: GRANT })
  })
})
