import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentTabController } from '../src/agent-tab-controller.ts'

const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); vi.restoreAllMocks() })

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-agent-tab-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const dom = new JSDOM('<button id=save>Save</button><input id=name value=Hello><input id=choice type=checkbox><select id=select><option value=a>A</option><option value=b>B</option></select>', { url: 'https://example.test/', runScripts: 'outside-only' })
  cleanup.push(() =>{  dom.window.close() })
  const events = new EventEmitter()
  const nodes = new Map<number, Node>()
  const ids = new Map<Node, number>()
  const calls: Array<{ method: string; params?: Record<string, unknown> | undefined }> = []
  let next = 2
  let documentId = 1
  let attached = false
  let destroyed = false
  let url = 'https://example.test/'
  let finishNavigation = true
  const identify = (node: Node): number => {
    let id = ids.get(node)
    if (id === undefined) { id = next++; ids.set(node, id); nodes.set(id, node) }
    return id
  }
  const guest = {
    getURL: () => url, getTitle: () => 'Example', isDestroyed: () => destroyed,
    capturePage: vi.fn(async () => ({ toPNG: () => Buffer.from('captured-viewport') })),
    debugger: {
      attach: vi.fn((_version: string) => { attached = true }), detach: vi.fn(() => { attached = false }), isAttached: () => attached,
      on: events.on.bind(events), off: events.off.bind(events),
      sendCommand: vi.fn(async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
        calls.push({ method, params })
        if (method === 'DOM.getDocument') return { root: { nodeId: documentId, backendNodeId: documentId } }
        if (method === 'DOM.querySelectorAll') return { nodeIds: [...dom.window.document.querySelectorAll(String(params?.selector))].map(identify) }
        if (method === 'DOM.describeNode') return { node: { backendNodeId: params?.nodeId } }
        if (method === 'DOM.resolveNode') { if (!nodes.has(Number(params?.backendNodeId))) throw new Error('Node is no longer available'); return { object: { objectId: String(params?.backendNodeId) } } }
        if (method === 'Runtime.callFunctionOn') {
          try {
            const node = nodes.get(Number(params?.objectId))
            const args = (params?.arguments as Array<{ value: unknown }> | undefined)?.map(arg => arg.value) ?? []
            const fn = dom.window.eval('(' + String(params?.functionDeclaration) + ')') as (...args: unknown[]) => unknown
            return { result: { value: await fn.apply(node, args) } }
          } catch (error) { return { exceptionDetails: { text: error instanceof Error ? error.message : String(error) } } }
        }
        if (method === 'Runtime.evaluate') { try { return { result: { value: dom.window.eval(String(params?.expression)) } } } catch (error) { return { exceptionDetails: { text: String(error) } } } }
        if (method === 'Input.insertText') { const input = dom.window.document.activeElement as HTMLInputElement; const start = input.selectionStart ?? input.value.length; const end = input.selectionEnd ?? start; input.value = input.value.slice(0, start) + String(params?.text) + input.value.slice(end); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); return {} }
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } }
        if (method === 'Page.getNavigationHistory') return { currentIndex: 1, entries: [{ id: 10 }, { id: 11 }] }
        if (method === 'Page.navigate' || method === 'Page.reload' || method === 'Page.navigateToHistoryEntry') {
          if (typeof params?.url === 'string') url = params.url
          documentId += 100
          events.emit('message', {}, 'Page.frameNavigated', { frame: { id: 'main', url } })
          if (finishNavigation) queueMicrotask(() => events.emit('message', {}, 'Page.frameStoppedLoading', { frameId: 'main' }))
          return { frameId: 'main', loaderId: 'loader' }
        }
        return {}
      }),
    },
  }
  const controller = new AgentTabController(guest, directory, target => target.startsWith('https://'))
  const run = (commands: readonly (readonly string[])[], signal = new AbortController().signal) => controller.run(commands, signal)
  return {
    directory, dom, events, guest, controller, calls, run, setDocument: () => { documentId += 100 },
    setNavigationPending: () => { finishNavigation = false }, setDestroyed: () => { destroyed = true },
  }
}

it('retains document refs across batches and targets the original DOM node after reordering', async () => {
  const h = await fixture()
  const snapshot = await h.run([['snapshot', '-i']])
  expect(JSON.stringify(snapshot.results[0]?.result)).toContain('[ref=e1]')
  let clicks = 0
  const button = h.dom.window.document.getElementById('save')!
  button.addEventListener('click', () => { clicks++ })
  const extra = h.dom.window.document.createElement('button'); extra.textContent = 'Wrong'; h.dom.window.document.body.prepend(extra)
  expect((await h.run([['click', '@e1']])).results[0]?.success).toBe(true)
  expect(clicks).toBe(1)
  expect((await h.run([['click', '@e999']])).results[0]?.error).toContain('Unknown ref')
  h.setDocument()
  expect((await h.run([['click', '@e1']])).results[0]?.error).toContain('snapshot')
})

it('reports page evaluation exceptions and skips dependent commands', async () => {
  const h = await fixture()
  await h.run([['snapshot', '-i']])
  h.dom.window.document.getElementById('save')!.remove()
  const result = await h.run([['click', '@e1'], ['get', 'title']])
  expect(result.results[0]).toMatchObject({ success: false })
  expect(result.results[0]?.error).toContain('detached')
  expect(result.skipped).toBe(1)
})


it('includes page text in full snapshots and scopes interactive snapshots', async () => {
  const h = await fixture()
  h.dom.window.document.body.insertAdjacentHTML('afterbegin', '<h1>Account overview</h1><p>Balance ready</p><section id=scope><a href="/details">Details</a></section>')
  const full = await h.run([['snapshot']])
  expect(JSON.stringify(full.results[0]?.result)).toContain('Balance ready')
  const scoped = await h.run([['snapshot', '-i', '-u', '-s', '#scope']])
  expect(JSON.stringify(scoped.results[0]?.result)).toContain('https://example.test/details')
  expect(JSON.stringify(scoped.results[0]?.result)).not.toContain('Save')
  expect((await h.run([['snapshot', '-s', '#missing']])).results[0]?.success).toBe(false)
  expect((await h.run([['snapshot', '--unsupported']])).results[0]?.success).toBe(false)
})

it('scrolls the viewport by the requested direction and distance without a ref', async () => {
  const h = await fixture()
  let x = 0; let y = 0
  h.dom.window.scrollBy = (left?: number | ScrollToOptions, top?: number) => {
    x += typeof left === 'number' ? left : left?.left ?? 0
    y += typeof left === 'number' ? top ?? 0 : left?.top ?? 0
  }
  expect((await h.run([['scroll', 'down', '500'], ['scroll', 'left', '100']])).results.every(row => row.success)).toBe(true)
  expect({ x, y }).toEqual({ x: -100, y: 500 })
  expect((await h.run([['scroll', 'down', 'invalid']])).results[0]?.success).toBe(false)
  expect({ x, y }).toEqual({ x: -100, y: 500 })
})

it('preserves escaped dash-prefixed text and rejects unsupported flags before acting', async () => {
  const h = await fixture()
  await h.run([['snapshot', '-i']])
  const input = h.dom.window.document.getElementById('name') as HTMLInputElement
  expect((await h.run([['fill', '@e2', '--', '-value'], ['type', '@e2', '--', '-suffix']])).results.every(row => row.success)).toBe(true)
  expect(input.value).toBe('-value-suffix')
  let clicks = 0
  h.dom.window.document.getElementById('save')!.addEventListener('click', () => { clicks++ })
  expect((await h.run([['click', '@e1', '--new-tab']])).results[0]?.success).toBe(false)
  expect(clicks).toBe(0)
  expect((await h.run([['screenshot', '--full']])).results[0]?.success).toBe(false)
  expect(h.guest.capturePage).not.toHaveBeenCalled()
})

it('rejects unsupported navigation and read arguments before dispatching commands', async () => {
  const h = await fixture()
  for (const command of [
    ['open', 'https://next.test/', '--new-tab'], ['navigation', 'https://next.test/', '--new-tab'],
    ['back', '--force'], ['reload', '--hard'], ['get', 'title', '--unsupported'], ['get', 'url', '--unsupported'],
  ]) {
    const output = await h.run([command])
    expect(output.results[0]?.success, command.join(' ')).toBe(false)
  }
  expect(h.calls.some(call => ['Page.navigate', 'Page.navigateToHistoryEntry', 'Page.reload'].includes(call.method))).toBe(false)
})

it('refuses non-select controls and absent options without changing their values', async () => {
  const h = await fixture()
  await h.run([['snapshot', '-i']])
  const input = h.dom.window.document.getElementById('name') as HTMLInputElement
  const select = h.dom.window.document.getElementById('select') as HTMLSelectElement
  expect((await h.run([['select', '@e2', 'b']])).results[0]?.success).toBe(false)
  expect(input.value).toBe('Hello')
  expect((await h.run([['select', '@e4', 'missing']])).results[0]?.success).toBe(false)
  expect(select.value).toBe('a')
  expect((await h.run([['select', '@e4', 'b']])).results[0]?.success).toBe(true)
  expect(select.value).toBe('b')
})

it('fills once and appends typed text once to the focused control', async () => {
  const h = await fixture()
  let inputs = 0
  const input = h.dom.window.document.getElementById('name') as HTMLInputElement
  input.addEventListener('input', () => { inputs++ })
  await h.run([['snapshot', '-i']])
  expect((await h.run([['fill', '@e2', 'Hi'], ['type', '@e2', ' world']])).results.every(row => row.success)).toBe(true)
  expect(input.value).toBe('Hi world')
  expect(inputs).toBe(2)
})

it('sends chord modifiers and key identity separately to the page', async () => {
  const h = await fixture()
  await h.run([['snapshot', '-i'], ['fill', '@e2', 'Selected text']])
  expect((await h.run([['press', 'Control+a'], ['press', 'Enter']])).results.every(row => row.success)).toBe(true)
  const input = h.dom.window.document.getElementById('name') as HTMLInputElement
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length])
  const keys = h.calls.filter(call => call.method === 'Input.dispatchKeyEvent').map(call => call.params)
  expect(keys).toMatchObject([
    { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65, commands: ['selectAll'] },
    { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2 },
    { type: 'keyDown', key: 'Enter', code: 'Enter', modifiers: 0, windowsVirtualKeyCode: 13 },
    { type: 'keyUp', key: 'Enter', code: 'Enter', modifiers: 0 },
  ])
  expect((await h.run([['press', 'Unsupported+a']])).results[0]?.success).toBe(false)
})

it('uses navigation history and waits for the main frame to stop loading before the next command', async () => {
  const h = await fixture()
  h.setNavigationPending()
  let settled = false
  const running = h.run([['back'], ['get', 'title']]).then((result) => { settled = true; return result })
  await vi.waitFor(() =>{  expect(h.calls.some(call => call.method === 'Page.navigateToHistoryEntry')).toBe(true) })
  expect(settled).toBe(false)
  h.events.emit('message', {}, 'Page.frameStoppedLoading', { frameId: 'child' })
  await Promise.resolve(); expect(settled).toBe(false)
  h.events.emit('message', {}, 'Page.frameStoppedLoading', { frameId: 'main' })
  expect((await running).results).toMatchObject([{ success: true }, { success: true, result: { title: 'Example' } }])
  expect(h.events.listenerCount('message')).toBe(0)
})

it('settles same-document navigation without waiting for a full-document load event', async () => {
  const h = await fixture()
  const send = h.guest.debugger.sendCommand.getMockImplementation()!
  h.guest.debugger.sendCommand.mockImplementation(async (method, params) => {
    if (method === 'Page.navigate') {
      h.events.emit('message', {}, 'Page.navigatedWithinDocument', { frameId: 'main', url: params?.url })
      return { frameId: 'main' }
    }
    return send(method, params)
  })
  const output = await h.run([['open', 'https://example.test/#details'], ['get', 'title']])
  expect(output.results).toMatchObject([{ success: true }, { success: true, result: { title: 'Example' } }])
  expect(h.controller.busy).toBe(false)
  expect(h.events.listenerCount('message')).toBe(0)
}, 2_000)

it('waits for pending CDP work on cancellation and discards its late success', async () => {
  const h = await fixture()
  const pending = Promise.withResolvers<unknown>()
  h.guest.debugger.sendCommand.mockImplementationOnce(async () => pending.promise)
  const abort = new AbortController()
  let settled = false
  const running = h.run([['snapshot', '-i'], ['get', 'title']], abort.signal).then((result) => { settled = true; return result })
  await vi.waitFor(() =>{  expect(h.guest.debugger.sendCommand).toHaveBeenCalled() })
  abort.abort(new Error('stopped')); await Promise.resolve(); expect(settled).toBe(false)
  pending.resolve({})
  const result = await running
  expect(result.results[0]).toMatchObject({ success: false })
  expect(result.results[0]?.error).toContain('stopped')
  expect(result.skipped).toBe(1)
  expect(h.controller.busy).toBe(false)
})

it('waits for navigation and stop-loading acknowledgements before releasing cancellation', async () => {
  const h = await fixture(); h.setNavigationPending()
  const entered = Promise.withResolvers<undefined>()
  const navigation = Promise.withResolvers<unknown>(); const stopped = Promise.withResolvers<unknown>()
  const send = h.guest.debugger.sendCommand.getMockImplementation()!
  h.guest.debugger.sendCommand.mockImplementation(async (method, params) => {
    if (method === 'Page.navigate') { entered.resolve(undefined); return navigation.promise }
    if (method === 'Page.stopLoading') return stopped.promise
    return send(method, params)
  })
  const abort = new AbortController(); let settled = false
  const running = h.run([['open', 'https://next.test/'], ['get', 'title']], abort.signal).then((result) => { settled = true; return result })
  await entered.promise; abort.abort()
  await vi.waitFor(() =>{  expect(h.guest.debugger.sendCommand).toHaveBeenCalledWith('Page.stopLoading') })
  await setImmediate()
  expect(settled).toBe(false); expect(h.controller.busy).toBe(true)
  stopped.resolve({}); await setImmediate()
  expect(settled).toBe(false)
  navigation.resolve({ frameId: 'main' })
  const result = await running
  expect(result.results[0]?.success).toBe(false); expect(result.skipped).toBe(1)
  expect(h.controller.busy).toBe(false); expect(h.events.listenerCount('message')).toBe(0)
})

it('stops loading on navigation cancellation and removes its event listener', async () => {
  const h = await fixture()
  h.setNavigationPending()
  const abort = new AbortController()
  const running = h.run([['open', 'https://next.test/'], ['get', 'title']], abort.signal)
  await vi.waitFor(() =>{  expect(h.calls.some(call => call.method === 'Page.navigate')).toBe(true) })
  abort.abort()
  const result = await running
  expect(result.results[0]?.success).toBe(false)
  expect(result.skipped).toBe(1)
  expect(h.calls.some(call => call.method === 'Page.stopLoading')).toBe(true)
  expect(h.events.listenerCount('message')).toBe(0)
})

it('writes screenshot bytes to a readable owned file and rejects paths before capture', async () => {
  const h = await fixture()
  for (const path of ['../escape.png', 'C:\\escape.png', 'capture:secret.png', 'folder' + String.fromCharCode(92) + 'page.png']) {
    const invalid = await h.run([['screenshot', path]])
    expect(invalid.results[0]?.success).toBe(false)
  }
  expect(h.guest.capturePage).not.toHaveBeenCalled()
  expect((await h.run([['screenshot', 'page\r.png']])).results[0]?.success).toBe(false)
  const output = await h.run([['screenshot', 'review.png']])
  expect(output.files).toEqual([join(h.directory, 'review.png')])
  expect(await readFile(output.files[0]!, 'utf8')).toBe('captured-viewport')
})

it('rejects a busy debugger and unsupported operations without side effects', async () => {
  const h = await fixture()
  h.guest.debugger.attach('1.3')
  expect((await h.run([['click', '@e1']])).results[0]?.error).toContain('debugger')
  expect(h.guest.debugger.detach).not.toHaveBeenCalled()
  h.guest.debugger.detach()
  expect((await h.run([['eval', 'document.cookie'], ['get', 'title']])).skipped).toBe(1)
  h.setDestroyed()
  expect((await h.run([['get', 'title']])).results[0]?.success).toBe(false)
})
