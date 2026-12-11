/** Exercise the shipped sidebar, guest leases and debugger in a real Electron Chromium window. */
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron, chromium } from 'playwright'
import { newEnglishPage } from '../support.ts'
import { build } from 'vite'
import { expect, it } from 'vitest'
import { launchWebScaffold, seedSession, webSnapshotMode } from '../scaffold.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

it.skipIf(webSnapshotMode() === 'record')('captures and revokes local debugging through the assembled sidebar and Electron guest lease', async () => {
  const app = createServer((request, response) => {
    if (request.url?.startsWith('/status')) { response.writeHead(202).end(); return }
    if (request.url?.startsWith('/task.js')) {
      const map = { version: 3, sources: ['private/TEST_SOURCE.ts'], names: [], mappings: 'AAAA;AAKA;AACA' }
      response.writeHead(200, { 'Content-Type': 'text/javascript' }).end([
        'function runWork() {', '  document.title = "Task complete";', '}',
        'setInterval(() => { window.tick = 1 }, 100);',
        '//# sourceMappingURL=data:application/json;base64,' + Buffer.from(JSON.stringify(map)).toString('base64'),
      ].join('\n'))
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>Local task</title><button onclick="console.warn(123);fetch('/status?private=TEST_QUERY');setTimeout(() => { throw new TypeError(123) }, 1)">Run</button><button onclick="setTimeout(runWork, 25)">Mapped task</button><a href="/destination">Next page</a><script src="/task.js"></script>`)
  })
  const dir = await mkdtemp(join(tmpdir(), 'dsh-local-debug-'))
  const shell = await launchWebScaffold({ extraOverlayPath: here('../sidebar-browser.overlay.yml') })
  try {
    await mkdir(join(dir, 'profile'))
    await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve))
    const origin = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
    const id = await seedSession(shell, await readFile(here('../../../../snapshots/web/fresh-round-trip/session.v3.jsonl'), 'utf8'), 'local-debug')
    await build({ configFile: false, logLevel: 'silent', build: { outDir: dir, emptyOutDir: false,
      lib: { entry: here('./fixture-preload.ts'), formats: ['cjs'], fileName: () => 'preload.cjs' }, rollupOptions: { external: ['electron'] } } })
    const electronEnv = { ...process.env }
    delete electronEnv.ELECTRON_RUN_AS_NODE
    const desktop = await _electron.launch({ timeout: 20_000, executablePath: createRequire(here('../../../desktop/package.json'))('electron') as string,
      args: [here('./fixture-electron.mjs'), '--lang=en-US', '--user-data-dir=' + join(dir, 'profile'), '--disable-gpu'],
      env: { ...electronEnv, TEST_DEBUG_APP: shell.authenticatedUrl, TEST_DEBUG_PRELOAD: join(dir, 'preload.cjs') } })
    try {
      const page = await desktop.firstWindow({ timeout: 30_000 })
      page.setDefaultTimeout(20_000)
      const tree = page.getByRole('treeitem').first()
      await tree.waitFor({ timeout: 75_000 })
      if (await tree.getAttribute('aria-expanded') === 'false') await tree.click()
      await page.locator('[data-row-key="session:' + id + '"]').click()
      const column = page.locator('[data-rightbar-col]')
      await page.locator('[data-sidebar-right-expand]').click()
      await column.locator('[data-sidebar-right-guide-entry="browser"]').click()
      const input = column.getByRole('textbox', { name: 'Enter an HTTP(S) address' })
      await input.fill(origin + '/work?hidden=TEST_LABEL')
      await input.press('Enter')
      const guest = column.locator('webview[aria-label="Local task"]')
      await guest.waitFor()
      await column.getByRole('button', { name: 'Local development debugging' }).click()
      const card = column.getByRole('region', { name: 'Debug evidence' })
      await card.getByRole('button', { name: 'Debug this page I develop' }).click()
      await card.getByText(origin, { exact: true }).waitFor()
      await column.getByText('Agent not connected to this page', { exact: true }).waitFor()
      await card.getByText('Debugging consent does not give the Agent control; evidence in this panel is not sent to the Agent.', { exact: true }).waitFor()
      // Click the fixture's real button in the guest viewport (no script execution in the guest).
      await guest.click({ position: { x: 24, y: 18 } })
      await card.getByRole('button', { name: 'Refresh evidence' }).click()
      await expect.poll(async () => {
        await card.getByRole('button', { name: 'Refresh evidence' }).click()
        return card.innerText()
      }).toContain('Fetch · 202')
      expect(await card.innerText()).toContain('TypeError')
      expect(await card.innerText()).toContain('warning')
      await card.getByRole('button', { name: 'Capture visible page area' }).click()
      await expect.poll(async () => ({ image: await card.getByRole('img').count(),
        status: await card.getByRole('alert').allTextContents(), busy: await card.getByRole('button', { name: 'Capture visible page area' }).isDisabled() }),
      { timeout: 8000 }).toEqual({ image: 1, status: [], busy: false })
      await card.getByText(/Historical screenshot \(not live, not sent to the Agent\) · Capture started after event [1-9]/u).waitFor()
      expect(await card.innerText()).not.toMatch(/TEST_|private=/u)
      await card.getByRole('button', { name: 'Sample performance' }).click()
      await card.getByText('Nodes', { exact: true }).waitFor()
      const script = card.getByRole('combobox', { name: 'Select script' })
      const mapped = script.locator('option').filter({ hasText: 'Inline map' })
      await script.selectOption({ label: await mapped.innerText() })
      await card.getByRole('spinbutton', { name: 'Generated line number' }).fill('2')
      await card.getByRole('button', { name: 'Set breakpoint' }).click()
      await card.getByText(/Breakpoint at script .+, line 2/u).waitFor()
      await guest.click({ position: { x: 85, y: 18 } })
      const refresh = card.getByRole('button', { name: 'Refresh evidence' })
      await expect.poll(async () => { await refresh.click(); return card.getByRole('status').innerText() }).toContain('Original file 1, line 6, column 1')
      await card.getByRole('button', { name: 'Resume execution' }).click()
      const completed = column.locator('webview[aria-label="Task complete"]')
      await completed.waitFor()
      await card.getByRole('button', { name: 'Remove breakpoint' }).click()
      await card.getByRole('button', { name: 'Pause execution' }).click()
      await expect.poll(async () => { await refresh.click(); return card.getByRole('status').innerText() }).toContain('Paused at script')
      await card.getByRole('button', { name: 'Detach and clear evidence' }).click()
      await card.getByRole('button', { name: 'Debug this page I develop' }).waitFor()
      expect(await card.getByRole('img').count()).toBe(0)
      expect(await card.getByRole('listitem').count()).toBe(0)
      await card.getByRole('button', { name: 'Debug this page I develop' }).click()
      await card.getByText(origin, { exact: true }).waitFor()
      await completed.click({ position: { x: 155, y: 18 } })
      await card.getByRole('button', { name: 'Debug this page I develop' }).waitFor()
      expect(await card.getByRole('listitem').count()).toBe(0)
    } finally { await desktop.close() }
  } finally { app.closeAllConnections(); app.close(); await shell.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
}, 240_000)

it.skipIf(webSnapshotMode() === 'record')('reports all eight capability limitations through the assembled Web sidebar', async () => {
  const shell = await launchWebScaffold({ extraOverlayPath: here('../sidebar-browser.overlay.yml') })
  try {
    const id = await seedSession(shell, await readFile(here('../../../../snapshots/web/fresh-round-trip/session.v3.jsonl'), 'utf8'), 'web-debug')
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      await page.goto(shell.authenticatedUrl)
      const tree = page.getByRole('treeitem').first()
      await tree.waitFor()
      if (await tree.getAttribute('aria-expanded') === 'false') await tree.click()
      await page.locator('[data-row-key="session:' + id + '"]').click()
      await page.locator('[data-sidebar-right-expand]').click()
      const column = page.locator('[data-rightbar-col]')
      await column.locator('[data-sidebar-right-guide-entry="browser"]').click()
      await column.getByRole('button', { name: 'Local development debugging' }).click()
      const card = column.getByRole('region', { name: 'Debug evidence' })
      await card.getByText('No debug protocol').waitFor()
      await column.getByText('Agent not connected to this page', { exact: true }).waitFor()
      await card.getByText('Debugging consent does not give the Agent control; evidence in this panel is not sent to the Agent.', { exact: true }).waitFor()
      expect(await card.getByText('Unavailable on this carrier', { exact: true }).count()).toBe(8)
      expect(await card.getByRole('button').count()).toBe(0)
    } finally { await browser.close() }
  } finally { await shell.close() }
})

