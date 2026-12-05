/** A Chromium page supplies real CDP events to the same tab-scoped provider used by Desktop. */
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chromium, type BrowserContext, type CDPSession, type Page } from 'playwright'
import { expect, it } from 'vitest'
import * as browserUse from '@deepseek-ai/dsh-browser-use'

async function localApp() {
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/work.js')) {
      const map = { version: 3, sources: ['private/TEST_SOURCE.ts?key=hidden'], names: [], sourcesContent: ['TEST_SOURCE_CONTENT'], mappings: 'AAAA;AAKA;AACA' }
      response.writeHead(200, { 'Content-Type': 'text/javascript' }).end([
        'function localWork() {', '  document.title = "completed";', '}',
        'setInterval(() => { window.tick = 1 }, 100);',
        '//# sourceMappingURL=data:application/json;base64,' + Buffer.from(JSON.stringify(map)).toString('base64'),
      ].join('\n'))
      return
    }
    if (request.url?.startsWith('/mapped')) {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end('<button onclick="setTimeout(localWork, 35)">Run mapped task</button><script src="/work.js?key=TEST_URL"></script>')
      return
    }
    if (request.url?.startsWith('/result')) { response.writeHead(201).end('TEST_RESPONSE_BODY'); return }
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(
      '<button onclick="emitEvidence()">Run local task</button><script>' +
      'function emitEvidence() { console.warn("TEST_CONSOLE_SECRET");' +
      'fetch("/result/private-token?key=TEST_QUERY", {method:"POST",headers:{Authorization:"Bearer TEST_HEADER"},body:"TEST_BODY"});' +
      'setTimeout(() => {throw new TypeError("TEST_ERROR_SECRET")}, 0); }</script>')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { origin: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }) }
}

/** Adapt only the Chromium transport to Electron's page debugger event signatures. */
async function pageGuest(context: BrowserContext, page: Page) {
  const session = await context.newCDPSession(page)
  const debuggerEvents = new EventEmitter()
  for (const name of ['Runtime.executionContextCreated', 'Runtime.consoleAPICalled', 'Runtime.exceptionThrown', 'Network.requestWillBeSent', 'Network.responseReceived', 'Network.loadingFailed',
    'Debugger.scriptParsed', 'Debugger.paused', 'Debugger.resumed'] as const) {
    session.on(name, data => debuggerEvents.emit('message', {}, name, data, ''))
  }
  let attached = false
  let loadingMainFrame = false
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loadingMainFrame = true
  })
  page.on('load', () => { loadingMainFrame = false })
  const guest = Object.assign(new EventEmitter(), {
    isDestroyed: () => page.isClosed(), isLoadingMainFrame: () => loadingMainFrame, getURL: () => page.url(),
    debugger: Object.assign(debuggerEvents, {
      attach: () => { attached = true }, isAttached: () => attached,
      detach: () => { attached = false; void session.detach().catch(() => {}); debuggerEvents.emit('detach') },
      sendCommand: (method: string, params?: Record<string, unknown>) => session.send(method as Parameters<CDPSession['send']>[0], params),
    }),
  })
  page.on('close', () => guest.emit('destroyed'))
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) guest.emit('did-start-navigation', { isMainFrame: true }) })
  return guest
}

it('collects a bounded, redacted evidence card from only the local page explicitly selected', async () => {
  expect(browserUse).toHaveProperty('LocalTabDebugger')
  const app = await localApp()
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext()
    const [selected, other] = await Promise.all([context.newPage(), context.newPage()])
    await Promise.all([selected.goto(app.origin + '/one?private=TEST_TAB'), other.goto(app.origin + '/two')])
    const debug = new browserUse.LocalTabDebugger(await pageGuest(context, selected), () => true)
    try {
      const attached = await debug.run({ action: 'attach', expectedUrl: selected.url(), ownProject: true })
      if (!attached.ok || !attached.card) throw new Error('Local page did not attach')
      const grant = attached.card.grant
      await other.getByRole('button').click()
      await selected.getByRole('button').click()
      const read = async () => {
        const result = await debug.run({ action: 'read', grant })
        if (!result.ok || !result.card) throw new Error('Missing evidence')
        return result.card
      }
      await expect.poll(async () => (await read()).events.filter(row => row.kind === 'network' && row.status === 201).length).toBe(1)
      await expect.poll(async () => (await read()).events).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'console', level: 'warning' }), expect.objectContaining({ kind: 'error', category: 'TypeError' }),
      ]))
      const evidence = await read()
      expect(evidence.events.filter(row => row.kind === 'console' && row.level === 'warning')).toHaveLength(1)
      expect(JSON.stringify(evidence)).not.toMatch(/TEST_|private-token|Authorization/u)
      await selected.evaluate(() => { for (let i = 0; i < 72; i++) console.info(i) })
      await expect.poll(async () => (await read()).events.filter(event => event.kind === 'console' && event.level === 'info').length).toBe(64)
      const bounded = await read()
      expect(bounded.events).toHaveLength(64)
      expect(bounded.events.at(-1)!.seq - bounded.events[0]!.seq).toBe(63)
      const captured = await debug.run({ action: 'screenshot', grant })
      if (!captured.ok || !captured.card) throw new Error('Missing screenshot')
      expect(captured.card.screenshot?.afterEvent).toBe(bounded.events.at(-1)!.seq)
      expect(captured.card.screenshot?.dataUrl).toMatch(/^data:image\/jpeg;base64,\/9j\//u)
      expect(captured.card.origin).toBe(app.origin)
      expect(JSON.stringify(captured.card)).not.toMatch(/TEST_|private-token|Authorization/u)
      expect(captured.card.screenshot!.dataUrl.length).toBeLessThan(262180)
      expect(await debug.run({ action: 'detach', grant })).toEqual({ ok: true, card: null })
      expect(await debug.run({ action: 'read', grant })).toEqual({ ok: false, reason: 'expired' })
    } finally { debug.dispose() }
  } finally { await browser.close(); await app.close() }
})

it('maps a user breakpoint to original coordinates, resumes execution and samples fixed Chromium metrics', async () => {
  const app = await localApp()
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto(app.origin + '/mapped')
    const debug = new browserUse.LocalTabDebugger(await pageGuest(context, page), () => true)
    try {
      const attach = await debug.run({ action: 'attach', expectedUrl: page.url(), ownProject: true })
      if (!attach.ok || !attach.card) throw new Error('Local page did not attach')
      const { grant, capabilities } = attach.card
      expect(capabilities).toMatchObject({ performance: true, sourceMap: true, breakpoints: true, pause: true })
      const script = attach.card.scripts.find(source => source.map === 'inline')
      if (!script) throw new Error('Inline mapping not discovered')
      const metric = await debug.run({ action: 'performance', grant })
      expect(metric).toMatchObject({ ok: true, card: { metrics: { Nodes: expect.any(Number), TaskDuration: expect.any(Number) } } })
      const result = await debug.run({ action: 'breakpoint', grant, script: script.id, line: 2 })
      expect(result).toMatchObject({ ok: true, card: { breakpoint: { line: 2, script: script.id } } })
      await page.getByRole('button').click()
      const read = () => debug.run({ action: 'read', grant })
      await expect.poll(read).toMatchObject({ card: { paused: { script: script.id, line: 2, original: { source: 1, line: 6, column: 1 } } } })
      expect(JSON.stringify(await read())).not.toContain('TEST_')
      expect(await debug.run({ action: 'resume', grant })).toMatchObject({ ok: true })
      await expect.poll(() => page.title()).toBe('completed')
      expect(await debug.run({ action: 'removeBreakpoint', grant })).toMatchObject({ ok: true, card: { breakpoint: null } })
      expect(await debug.run({ action: 'pause', grant })).toMatchObject({ ok: true })
      await expect.poll(read).toMatchObject({ card: { paused: { script: script.id } } })
      expect(await debug.run({ action: 'detach', grant })).toEqual({ ok: true, card: null })
      expect(await page.title()).toBe('completed')
    } finally { debug.dispose() }
  } finally { await browser.close(); await app.close() }
})
