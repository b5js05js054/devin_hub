/** Lifecycle and partial protocol support at the native debugger boundary. */
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { LocalTabDebugger } from '../src/index.ts'

function nativeGuest() {
  const gate = Promise.withResolvers<{ data: string }>()
  const source = { url: 'http://localhost:4200/dev', allowed: true, attached: false, loadingMainFrame: false }
  const wire = Object.assign(new EventEmitter(), {
    isAttached: () => source.attached,
    attach: () => { source.attached = true }, detach: () => { source.attached = false; wire.emit('detach') },
    sendCommand: vi.fn(async (method: string) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url: source.url } } }
      if (method === 'Performance.enable') throw new Error('Unsupported')
      if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: { clientWidth: 100, clientHeight: 50, pageX: 0, pageY: 0 } }
      if (method === 'Page.captureScreenshot') return gate.promise
      return {}
    }),
  })
  const guest = Object.assign(new EventEmitter(), { debugger: wire, isDestroyed: () => false, isLoadingMainFrame: () => source.loadingMainFrame, getURL: () => source.url })
  const debug = new LocalTabDebugger(guest, () => source.allowed)
  const attach = () => debug.run({ action: 'attach', ownProject: true, expectedUrl: source.url })
  return { attach, debug, guest, gate, source, wire }
}

it('rejects a changed document, remote page, host denial and unconfirmed ownership before attaching', async () => {
  const h = nativeGuest()
  try {
    expect(await h.debug.run({ action: 'attach', expectedUrl: h.source.url })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(await h.debug.run({ action: 'attach', ownProject: true, expectedUrl: h.source.url + '/other' })).toMatchObject({ ok: false, reason: 'expired' })
    for (const url of ['file:///tmp/dev', 'https://localhost.example.org/dev', 'http://secret@localhost/dev', 'https://example.test/']) {
      h.source.url = url
      expect(await h.attach()).toMatchObject({ ok: false, reason: 'local-only' })
    }
    h.source.allowed = false
    h.source.url = 'http://127.0.0.1:4200/'
    expect(await h.attach()).toMatchObject({ ok: false, reason: 'local-only' })
    expect(h.wire.sendCommand).not.toHaveBeenCalled()
  } finally { h.debug.dispose() }
})

it('drops a late screenshot and its expired grant after navigation, including after reattaching the same URL', async () => {
  const h = nativeGuest()
  try {
    const first = await h.attach()
    if (!first.ok || !first.card) throw new Error('missing card')
    const grant = first.card.grant
    expect(first.card.capabilities).toMatchObject({ performance: false, network: true })
    expect(await h.debug.run({ action: 'performance', grant })).toMatchObject({ ok: false, reason: 'unavailable' })
    for (const action of ['evaluate', 'getCookies', 'intercept', 'fetch', 'setScriptSource']) {
      expect(await h.debug.run({ action, grant })).toMatchObject({ ok: false, reason: 'invalid' })
    }
    const pending = h.debug.run({ action: 'screenshot', grant })
    await vi.waitFor(() => expect(h.wire.sendCommand).toHaveBeenCalledWith('Page.captureScreenshot', expect.anything()))
    expect(await h.debug.run({ action: 'pause', grant })).toMatchObject({ ok: false, reason: 'busy' })
    h.source.loadingMainFrame = true
    h.guest.emit('did-start-navigation', { isMainFrame: true })
    expect(await h.attach()).toEqual({ ok: false, reason: 'expired' })
    h.source.loadingMainFrame = false
    const second = await h.attach()
    if (!second.ok || !second.card) throw new Error('missing second grant')
    h.gate.resolve({ data: '/9j/AAAA' })
    expect(await pending).toEqual({ ok: false, reason: 'expired' })
    expect(await h.debug.run({ action: 'read', grant })).toEqual({ ok: false, reason: 'expired' })
    expect(second.card.grant).not.toBe(grant)
    expect(second.card.screenshot).toBeUndefined()
    h.source.allowed = false
    expect(await h.debug.run({ action: 'read', grant: second.card.grant })).toEqual({ ok: false, reason: 'expired' })
    expect(h.source.attached).toBe(false)
  } finally { h.debug.dispose() }
})

it('tracks failed requests using bounded main-frame metadata without echoing an error or request URL', async () => {
  const h = nativeGuest()
  try {
    const result = await h.attach()
    if (!result.ok || !result.card) throw new Error('missing card')
    const emit = (method: string, data: object) => h.wire.emit('message', {}, method, data)
    for (const [id, frame] of [['1', 'other'], ['2', 'main']]) {
      emit('Network.requestWillBeSent', { requestId: id, frameId: frame, type: 'Fetch', request: { url: h.source.url + '?key=TEST_PRIVATE' } })
      emit('Network.loadingFailed', { requestId: id, type: 'Fetch', errorText: 'TEST_PRIVATE', canceled: false })
    }
    const read = await h.debug.run({ action: 'read', grant: result.card.grant })
    expect(read).toMatchObject({ card: { events: [{ kind: 'network', status: 0, resource: 'Fetch', site: 'local' }] } })
    expect(JSON.stringify(read)).not.toContain('TEST_PRIVATE')
  } finally { h.debug.dispose() }
})

it('ends an unanswered screenshot without replay and releases the debugger', async () => {
  const h = nativeGuest()
  try {
    const result = await h.attach()
    if (!result.ok || !result.card) throw new Error('missing card')
    vi.useFakeTimers()
    const pending = h.debug.run({ action: 'screenshot', grant: result.card.grant })
    await vi.advanceTimersByTimeAsync(5_001)
    expect(h.source.attached).toBe(false)
    expect(await pending).toMatchObject({ ok: false })
    expect(h.wire.sendCommand.mock.calls.filter(([name]) => name === 'Page.captureScreenshot')).toHaveLength(1)
  } finally { vi.useRealTimers(); h.debug.dispose(); h.gate.resolve({ data: '' }) }
})

it('releases an unsolicited page-triggered pause without disclosing stack data', async () => {
  const h = nativeGuest()
  try {
    const result = await h.attach()
    if (!result.ok || !result.card) throw new Error('missing card')
    const emit = (name: string, data: object) => h.wire.emit('message', {}, name, data)
    emit('Runtime.executionContextCreated', { context: { id: 7, auxData: { isDefault: true, frameId: 'main' } } })
    emit('Debugger.scriptParsed', { scriptId: '55', executionContextId: 7, url: h.source.url, endLine: 10 })
    emit('Debugger.paused', { reason: 'other', hitBreakpoints: [], callFrames: [{ location: { scriptId: '55', lineNumber: 1, columnNumber: 1 } }] })
    expect(await h.debug.run({ action: 'read', grant: result.card.grant })).toEqual({ ok: false, reason: 'expired' })
    expect(h.source.attached).toBe(false)
  } finally { h.debug.dispose() }
})


it('keeps the event number at capture time when later evidence arrives', async () => {
  const h = nativeGuest()
  try {
    const result = await h.attach()
    if (!result.ok || !result.card) throw new Error('missing card')
    const grant = result.card.grant
    const response = () => h.wire.emit('message', {}, 'Network.responseReceived', { frameId: 'main', type: 'Fetch', response: { url: h.source.url, status: 202 } })
    response()
    const pending = h.debug.run({ action: 'screenshot', grant })
    await vi.waitFor(() => expect(h.wire.sendCommand).toHaveBeenCalledWith('Page.captureScreenshot', expect.anything()))
    response()
    h.gate.resolve({ data: '/9j/AAAA' })
    expect(await pending).toMatchObject({ card: { screenshot: { afterEvent: 1 }, events: [{ seq: 1 }, { seq: 2 }] } })
  } finally { h.debug.dispose() }
})

