/** Owner reading marks through isolated Chromium contexts and the real Session control stream. */
import { readFile } from 'node:fs/promises'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, seedSession, watchConsole } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const FIXTURE = new URL('../../../snapshots/web/seeded-history/session.v3.jsonl', import.meta.url)

it('shares manual Session reading marks between browser contexts and restores the mark on refresh', async () => {
  const scaffold = await launchWebScaffold()
  try {
    const fixture = await readFile(FIXTURE, 'utf8')
    const now = Date.now()
    const target = await seedSession(scaffold, fixture, 'reading-target', 'standard', { createdAt: now - 60_000 })
    const active = await seedSession(scaffold, fixture, 'reading-active', 'standard', { createdAt: now - 30_000 })
    const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd)
    await workspace.attachSession(target)
    await workspace.attachSession(active)
    await scaffold.ctx.sessionController.rename({ sessionId: target, title: 'Reading target' })
    await scaffold.ctx.sessionController.rename({ sessionId: active, title: 'Active reading session' })
    const browser = await chromium.launch()
    try {
      const first = await newEnglishPage(browser)
      const second = await newEnglishPage(browser)
      const consoles = [watchConsole(first), watchConsole(second)]
      const row = (page: Page) => page.locator('[data-row-key="session:' + target + '"]')
      const keepOtherOpen = async (page: Page): Promise<void> => {
        await page.getByRole('button', { name: 'New session', exact: true }).last().waitFor()
        const sidebarToggle = page.getByRole('button', { name: 'Open sidebar', exact: true })
        if (await sidebarToggle.isVisible()) await sidebarToggle.click()
        const tree = page.getByRole('tree', { name: 'Sessions', exact: true })
        await tree.waitFor()
        const group = tree.locator('[data-row-key^="workspace:"]').first()
        await group.waitFor()
        if (await group.getAttribute('aria-expanded') !== 'true') await group.click()
        await page.locator('[data-row-key="session:' + active + '"]').click()
        await expect.poll(() => row(page).getAttribute('aria-selected')).toBe('false')
      }
      const menuItem = (page: Page, read: boolean) => page.getByRole('menuitem', { name: read ? 'Mark as read' : 'Mark as unread', exact: true })
      const openMenu = async (page: Page): Promise<void> => {
        await row(page).hover()
        await row(page).getByRole('button', { name: /^Session actions for/u }).click()
      }
      for (const page of [first, second]) {
        await page.addInitScript(({ account, current }) => {
          if (localStorage.getItem('dsh.workspace.view.v5') !== null) return
          localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: current }))
          localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({
            groupBy: 'workspace', orderBy: 'updated', groupExpansion: { [account]: true },
            sessionOrderByAccount: {}, archivedFilter: 'default',
          }))
        }, { account: workspace.id, current: active })
        await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
        await keepOtherOpen(page)
      }
      await openMenu(first)
      await menuItem(first, false).click()
      await openMenu(second)
      await menuItem(second, true).waitFor()
      await second.reload({ waitUntil: 'load' })
      await keepOtherOpen(second)
      await openMenu(second)
      await menuItem(second, true).click()
      await openMenu(first)
      await menuItem(first, false).waitFor()
      expect(consoles.flatMap(console => console.pageErrors)).toEqual([])
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
})
