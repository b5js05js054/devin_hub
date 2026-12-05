// Exercise the Desktop plugin's shipped settings page and local route without connecting a personal browser.
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { stageDesktopBrowserBundle } from '../../desktop/scripts/stage-browser-bundle.ts'
import { launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage, openSettings } from './support.ts'

it.skipIf(process.platform !== 'win32' || webSnapshotMode() === 'record')('shows and revokes consent through the shipped personal browser settings', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'dsh-settings-browser-runtime-'))
  try {
    await writeFile(join(runtime, 'package.json'), JSON.stringify({ private: true }))
    const [name] = stageDesktopBrowserBundle(runtime, 'win32')
    if (!name) throw new Error('missing staged Windows browser bundle')
    const modules = join(runtime, 'node_modules')
    await mkdir(join(modules, '@deepseek-ai'), { recursive: true })
    for (const [dependency, source] of [
      ['dsh-mcp-client', '../../../packages/mcp/mcp-client/'],
      ['schemastery', '../../../vendor/schemastery/'],
    ] as const) {
      await symlink(fileURLToPath(new URL(source, import.meta.url)), join(modules, '@deepseek-ai', dependency), 'junction')
    }
    const settings = join(runtime, 'disabled-input.yml')
    await writeFile(settings, '- id: mcp-dsh-computer-use-win\n  config: { computerUseEnabled: false, browserEnabled: false }\n')
    const controls = async () => (await readdir(tmpdir())).filter(dir => dir.startsWith('dsh-wcu-control-' + String(process.pid) + '-'))
    const before = new Set(await controls())
    const scaffold = await launchWebScaffold({
      profile: { hmr: false, packages: [{ dir: join(modules, name), enabled: true }] }, extraOverlayPath: settings,
    })
    try {
      const [control] = (await controls()).filter(dir => !before.has(dir))
      if (!control) throw new Error('the plugin did not create a control directory in this test process')
      const tab = 'tu0123456789abcdef0123456789abcdef'
      const pageOrigin = 'https://example.com'
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        const console = watchConsole(page)
        await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
        await openSettings(page, 'en')
        const dialog = page.getByRole('dialog', { name: 'Settings' })
        await dialog.getByRole('button', { name: 'Computer Use', exact: true }).click()
        const access = dialog.locator('[data-wincu-tab-access]')
        const refresh = access.getByRole('button', { name: 'Show or refresh tabs' })
        await refresh.click()
        await access.getByText('No personal tabs discovered', { exact: true }).waitFor()
        // Only the external browser's discovery record is a fixture. The UI, Host inventory and revocation route are real.
        await writeFile(join(tmpdir(), control, 'user-tabs.json'), JSON.stringify({ tabs: { [tab]: {
          label: 'Account (https://example.com/private?token=secret)', origin: pageOrigin, requiresApproval: true, approved: true,
        } } }))
        await refresh.click()
        const row = access.getByRole('listitem').filter({ hasText: tab })
        await row.getByText(pageOrigin, { exact: false }).waitFor()
        expect(await row.innerText()).not.toContain('secret')
        expect(await access.ariaSnapshot()).toMatchInlineSnapshot(`
          "- strong: Personal browser tab access
          - paragraph: Access applies to one tab on this connection. Revoking expires its references. An action already sent may have taken effect.
          - button "Show or refresh tabs"
          - list:
            - listitem:
              - code: tu0123456789abcdef0123456789abcdef
              - text: https://example.com Approved
              - button "Revoke access"
          - status"
        `)
        await row.getByRole('button', { name: 'Revoke access' }).click()
        await expect.poll(() => access.getByRole('status').textContent()).toBe('Access revoked')
        const updated = page.waitForResponse(response => response.url().endsWith('/dsh-computer-use-win/api/user-tabs') && response.request().method() === 'GET')
        await refresh.click()
        expect(await (await updated).json()).toEqual({ ok: true, tabs: [] })
        await access.getByText('No personal tabs discovered', { exact: true }).waitFor()
        expect(await access.getByRole('listitem').count()).toBe(0)
        expect(console.pageErrors).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally { await rm(runtime, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}, 120_000)
