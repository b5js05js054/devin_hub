/** The shipped browser tool drives the explicitly authorized real Electron sidebar guest. */
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'
import { build } from 'vite'
import { expect, it } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { AgentBrowserOutput } from '@deepseek-ai/dsh-browser-use'
import { launchWebScaffold, seedSession, webSnapshotMode } from '../scaffold.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

it.skipIf(webSnapshotMode() === 'record')('controls the visible guest, preserves Stop, and reauthorizes only from Allow', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end("<!doctype html><title>Same-page fixture</title><h1>Shared review page</h1><p>Visible page text</p><input aria-label=\"Name\" value=\"Initial\"><button onclick=\"document.title=document.querySelector('input').value\">Apply</button>")
  })
  const directory = await mkdtemp(join(tmpdir(), 'dsh-agent-sidebar-'))
  const shell = await launchWebScaffold({ extraOverlayPath: here('../sidebar-browser.overlay.yml'),
    agentPresets: { default: 'same-page', definitions: [{ id: 'same-page', plugins: [
      { id: 'tool-browser', name: '@deepseek-ai/dsh-tool-browser', config: { unbound: 'refuse' } },
    ] }] } })
  try {
    await mkdir(join(directory, 'profile'))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = 'http://127.0.0.1:' + String((server.address() as AddressInfo).port)
    const id = await seedSession(shell, await readFile(here('../../../../snapshots/web/fresh-round-trip/session.v3.jsonl'), 'utf8'), 'same-page-agent', 'same-page')
    await build({ configFile: false, logLevel: 'silent', build: { outDir: directory, emptyOutDir: false,
      lib: { entry: here('./fixture-preload.ts'), formats: ['cjs'], fileName: () => 'preload.cjs' }, rollupOptions: { external: ['electron'] } } })
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    const desktop = await _electron.launch({ timeout: 30_000, executablePath: createRequire(here('../../../desktop/package.json'))('electron') as string,
      args: [here('./fixture-electron.mjs'), '--lang=en-US', '--user-data-dir=' + join(directory, 'profile'), '--disable-gpu'],
      env: { ...env, TEST_DEBUG_APP: shell.authenticatedUrl, TEST_DEBUG_PRELOAD: join(directory, 'preload.cjs') } })
    try {
      const page = await desktop.firstWindow({ timeout: 30_000 }); page.setDefaultTimeout(30_000)
      const tree = page.getByRole('treeitem').first(); await tree.waitFor({ timeout: 75_000 })
      if (await tree.getAttribute('aria-expanded') === 'false') await tree.click()
      await page.locator('[data-row-key="session:' + id + '"]').click()
      await page.locator('[data-sidebar-right-expand]').click()
      const column = page.locator('[data-rightbar-col]')
      await column.locator('[data-sidebar-right-guide-entry="browser"]').click()
      const address = column.getByRole('textbox', { name: 'Enter an HTTP(S) address' })
      await address.fill(origin + '/work'); await address.press('Enter')
      const guest = column.locator('webview[aria-label="Same-page fixture"]'); await guest.waitFor()
      await expect.poll(() => shell.ctx.agents.get(id) !== undefined).toBe(true)
      const agent = shell.ctx.agents.get(id)!
      let sequence = 0
      const run = async (commands: string[][]): Promise<AgentBrowserOutput> => {
        const result = await shell.ctx.tools.execute({ name: 'browser', arguments: { commands }, agent, callId: ToolCallId('same-page-' + String(++sequence)), signal: new AbortController().signal })
        if (result.isError) throw new Error(result.content.map(part => part.type === 'text' ? part.text : '').join(''))
        const value = result.value
        if (value === null || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.results) || !Array.isArray(value.files) || typeof value.skipped !== 'number') throw new Error('Invalid browser output')
        return value as AgentBrowserOutput & typeof value
      }
      const beforeAllow = await run([['get', 'title']])
      expect(beforeAllow.results[0]?.success).toBe(false)
      expect(beforeAllow.results[0]?.error).toContain('Allow')
      await column.getByRole('button', { name: 'Allow Agent to control this page' }).click()
      await column.getByText('Bound Session: ' + id, { exact: true }).waitFor()
      const snapshot = await run([['snapshot', '-i']])
      const text = JSON.stringify(snapshot.results[0]?.result)
      expect(text).toContain('Name'); expect(text).toContain('Apply')
      const full = await run([['snapshot']])
      expect(JSON.stringify(full.results[0]?.result)).toContain('Visible page text')
      const changed = await run([['fill', '@e1', 'Shared'], ['press', 'Control+a'], ['type', '@e1', '--', '-Shared'], ['click', '@e2'], ['get', 'title']])
      expect(changed.results).toMatchObject([{ success: true }, { success: true }, { success: true }, { success: true }, { success: true, result: { title: '-Shared' } }])
      await column.locator('webview[aria-label="-Shared"]').waitFor()
      const capture = await run([['screenshot', 'same-page.png']])
      expect(capture.files).toHaveLength(1)
      expect([...((await readFile(capture.files[0]!)).subarray(0, 8))]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
      await column.getByRole('button', { name: 'Stop Agent control' }).click()
      await column.getByText('Agent control stopped; Allow can resume it', { exact: true }).waitFor()
      expect((await run([['get', 'title']])).results[0]).toMatchObject({ success: false })
      await column.getByRole('button', { name: 'Allow Agent to control this page' }).click()
      expect((await run([['get', 'title']])).results[0]).toMatchObject({ success: true, result: { title: '-Shared' } })
      await column.locator('webview').click({ position: { x: 20, y: 12 } })
      await column.getByText('Agent control stopped; Allow can resume it', { exact: true }).waitFor()
      expect((await run([['get', 'title']])).results[0]).toMatchObject({ success: false })
    } finally { await desktop.close() }
  } finally {
    server.closeAllConnections(); server.close(); await shell.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}, 240_000)
