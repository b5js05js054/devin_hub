/** Keyless Web profile: a real browser reads the same gateway as the shipped settings page. */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type {} from '@deepseek-ai/dsh-settings'
import { expect, it, onTestFinished } from 'vitest'
import { compareOrRefreshGolden, launchWebScaffold } from '../../../../apps/web/tests/scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, openSettings } from '../../../../apps/web/tests/support.ts'

// The browser and its installed executable belong to the Web test harness.
const webRequire = createRequire(new URL('../../../../apps/web/package.json', import.meta.url))
const { chromium } = webRequire('playwright') as { chromium: { launch(): Promise<Parameters<typeof newEnglishPage>[0]> } }

it('reads deployment configuration from the shipped Web settings and refreshes from its Host', async () => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await openSettings(page, 'en')
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Built-in plugins', exact: true }).click()
  await settings.getByRole('tab', { name: 'Effective configuration' }).click()
  const panel = settings.getByRole('tabpanel', { name: 'Effective configuration' })
  const expected = scaffold.ctx.agentDefaultModel.currentSelection()
  await panel.getByRole('heading', { name: 'Model route' }).waitFor()
  expect(await panel.locator('dd').nth(0).innerText()).toContain(expected.provider)
  expect(await panel.locator('dd').nth(1).innerText()).toContain(expected.model)
  await panel.getByRole('heading', { name: 'Global tool registry' }).waitFor()
  await panel.getByText('Deployment Loader', { exact: true }).waitFor()
  await scaffold.ctx.settings.update('agent-default-model', { provider: 'offline-catalog', model: 'refreshed-route', reasoningEffort: 'high' })
  await panel.getByRole('button', { name: 'Refresh configuration' }).click()
  await panel.getByText('refreshed-route', { exact: false }).first().waitFor()
  expect(await panel.locator('dd').nth(0).innerText()).toContain('offline-catalog')
  expect(await panel.locator('dd').nth(2).innerText()).toContain('high')
  await panel.getByText('No route for this provider in the current catalog', { exact: true }).waitFor()
  await compareOrRefreshGolden(fileURLToPath(new URL('./effective-route.expected.md', import.meta.url)),
    await panel.locator('section').first().ariaSnapshot(), scaffold.mode)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
})

it('shows the selected conversation route and the preset modules loaded for that Agent', async () => {
  const scaffold = await launchWebScaffold({
    replayFixture: fileURLToPath(new URL('../../../../apps/web/tests/fixtures/deepseek-model-label-1017/session.v4.jsonl', import.meta.url)),
    replayProvidersOnly: true,
    replayProviders: [
      { id: 'deepseek-official', models: [{ id: 'deepseek-v4-flash', name: 'Default model' }] },
      { id: 'local-engine', models: [{ id: 'owl', name: 'Owl', reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high' }] },
    ],
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const trigger = page.getByRole('button', { name: /^Select model, current/ })
  await trigger.click()
  await page.getByRole('menuitem', { name: /^Model\b/ }).click()
  await page.getByRole('menuitemradio', { name: 'Owl', exact: true }).click()
  await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('false')
  await openSettings(page, 'en')
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Built-in plugins', exact: true }).click()
  await settings.getByRole('tab', { name: 'Effective configuration' }).click()
  const panel = settings.getByRole('tabpanel', { name: 'Effective configuration' })
  await panel.getByRole('heading', { name: 'Visible in the session registry' }).waitFor()
  expect(await panel.locator('dd').first().innerText()).toContain('local-engine')
  expect(await panel.locator('dd').nth(1).innerText()).toContain('owl')
  expect(await panel.locator('dd').nth(1).innerText()).toContain('Session selection')
  expect(await panel.locator('dd').nth(2).innerText()).toContain('high')
  await panel.getByRole('heading', { name: 'Modules active in this session' }).waitFor()
  const id = await panel.getByRole('combobox').inputValue()
  const agent = scaffold.ctx.agents.list().find(item => item.id === id)
  expect(agent).toBeDefined()
  const modules = scaffold.ctx.agentPresets.inspectCompositions(agent!.ctx)[0]?.modules ?? []
  expect(modules.length).toBeGreaterThan(0)
  await panel.getByText(modules[0]!.moduleName, { exact: true }).first().waitFor()
  await panel.getByRole('combobox').selectOption('')
  await panel.getByRole('heading', { name: 'Global tool registry' }).waitFor()
})
