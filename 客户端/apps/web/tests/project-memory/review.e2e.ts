/** Optional package installed in a real Web profile with two registered project directories. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole, webSnapshotMode } from '../scaffold.ts'
import { newEnglishPage, openSettings, ZH_BROWSER_LOCALE } from '../support.ts'

const dir = fileURLToPath(new URL('../../../../packages/experimental/project-memory/', import.meta.url))
const overlay = (name: string) => fileURLToPath(new URL(name, import.meta.url))

async function enter(page: Page, locale: 'en' | 'zh') {
  const title = locale === 'en' ? 'Project memory' : '项目记忆'
  await openSettings(page, locale)
  await page.getByRole('dialog').getByRole('button', { name: title, exact: true }).click()
  return page.getByRole('region', { name: title, exact: true })
}

it.skipIf(webSnapshotMode() === 'record')('reviews local notes through Settings and searches the latest explicit approval after reload', async () => {
  const host = await launchWebScaffold({ profile: { packages: [{ dir, enabled: true }] }, extraOverlayPath: [
    overlay('../pin-browse-picker.overlay.yml'), overlay('./offline.overlay.yml'),
  ] })
  onTestFinished(() => host.close())
  const ids = []
  for (const name of ['print-studio', 'press-room']) {
    const path = join(host.workspaceCwd, name)
    await mkdir(path)
    ids.push((await host.ctx.workspaceRegistry.create(path)).id)
  }
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const errors = watchConsole(page)
  await page.goto(host.authenticatedUrl)
  const panel = await enter(page, 'en')
  await panel.getByRole('combobox', { name: 'Project', exact: true }).selectOption(ids[0]!)
  await panel.getByLabel('Note', { exact: true }).fill('Use ivory stock for proofs.')
  await panel.getByLabel('Source', { exact: true }).fill('Studio guide')
  await panel.getByRole('button', { name: 'Propose memory' }).click()
  await panel.getByText('Pending approval', { exact: true }).waitFor()
  await panel.getByLabel('Search approved memories').fill('ivory')
  await panel.getByRole('button', { name: 'Search', exact: true }).click()
  await panel.getByText('No approved matches.').waitFor()
  await panel.getByRole('button', { name: 'Approve this version' }).click()
  await panel.getByText('Approved', { exact: true }).waitFor()
  await panel.getByRole('button', { name: 'Correct' }).click()
  await panel.getByLabel('Note', { exact: true }).fill('Use pearl stock for proofs.')
  await panel.getByLabel('Source', { exact: true }).fill('password=example-only')
  await panel.getByRole('button', { name: 'Propose correction' }).click()
  await panel.getByRole('alert').filter({ hasText: 'Remove sensitive information from the source.' }).waitFor()
  await panel.getByLabel('Source', { exact: true }).fill('Proof update')
  await panel.getByRole('button', { name: 'Propose correction' }).click()
  await panel.getByRole('button', { name: 'Approve this version' }).click()
  await panel.getByText('Approved', { exact: true }).waitFor()
  await panel.getByRole('combobox', { name: 'Project', exact: true }).selectOption(ids[1]!)
  await panel.getByText('This project has no memories.').waitFor()
  await page.reload()
  const zh = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 1000 } })
  const chineseErrors = watchConsole(zh)
  await zh.goto(host.authenticatedUrl)
  const chinese = await enter(zh, 'zh')
  await chinese.getByRole('combobox', { name: '项目', exact: true }).selectOption(ids[0]!)
  await chinese.getByLabel('检索已批准记忆').fill('pearl proof')
  await chinese.getByRole('button', { name: '检索', exact: true }).click()
  const results = chinese.getByRole('region', { name: '检索结果' })
  await results.getByText('Use pearl stock for proofs.', { exact: true }).waitFor()
  await results.getByText('Proof update', { exact: true }).waitFor()
  expect(await results.getByRole('article').locator('small, p').allTextContents()).toMatchInlineSnapshot(`
    [
      "第 2 版",
      "Use pearl stock for proofs.",
      "Proof update",
    ]
  `)
  await chinese.getByText('版本历史', { exact: true }).click()
  await chinese.getByText('Studio guide', { exact: true }).waitFor()
  await chinese.getByRole('button', { name: '删除', exact: true }).click()
  await chinese.getByRole('button', { name: '确认删除所有版本' }).click()
  await chinese.getByText('此项目还没有记忆。').waitFor()
  expect([...errors.pageErrors, ...chineseErrors.pageErrors]).toEqual([])
})
