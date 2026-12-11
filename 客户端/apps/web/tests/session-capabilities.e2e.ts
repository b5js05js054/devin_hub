/** Live capability selection and rechecks through the shipped Web graph and generated Host Remote. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser } from 'playwright'
import { expect, it, onTestFailed } from 'vitest'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { launchWebScaffold, seedSession, watchConsole, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/lifecycle-chrome/session.v3.jsonl', import.meta.url))

it('reads exactly the chosen live Session, rechecks current admission, and clears tools when the Session is unavailable', async () => {
  let scaffold: WebScaffold | undefined
  let browser: Browser | undefined
  try {
    scaffold = await launchWebScaffold({})
    const host = scaffold
    const fixture = await readFile(FIXTURE, 'utf8')
    const alpha = await seedSession(host, fixture, 'capabilities-alpha', 'standard')
    const beta = await seedSession(host, fixture, 'capabilities-beta', 'standard')
    const cold = await seedSession(host, fixture, 'capabilities-cold', 'standard')
    browser = await chromium.launch()
    const page = await newEnglishPage(browser)
    onTestFailed(() => saveFailureShot(page, 'web-e2e-session-capabilities'))
    const tripwire = watchConsole(page)
    await page.goto(host.authenticatedUrl, { waitUntil: 'load' })
    await page.locator('[class*=frame]').first().waitFor()
    const group = page.locator('[data-row-key^="workspace:"]').first()
    await group.waitFor()
    if (await group.getAttribute('aria-expanded') !== 'true') await group.click()
    const open = async (id: SessionId): Promise<void> => {
      await page.locator('[data-row-key="session:' + id + '"]').click()
      await expect.poll(() => host.ctx.agents.get(id) !== undefined).toBe(true)
    }
    await open(alpha)
    await open(beta)
    const first = host.ctx.agents.get(alpha)
    const second = host.ctx.agents.get(beta)
    if (first === undefined || second === undefined) throw new Error('Session selection did not attach both Agents')
    const tool = (name: string) => defineTool({ name, description: name, parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: async () => name })
    const remove = first.ctx.tools.register(tool('alpha_session_only'))
    second.ctx.tools.register(tool('beta_session_only'))
    first.ctx.tools.restrict({ deny: ['read'] })
    second.ctx.tools.presentAs('ptc')
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    const panel = page.getByRole('region', { name: 'Session tool capabilities', exact: true })
    await panel.getByRole('button', { name: 'Choose Session', exact: true }).waitFor()
    expect(await panel.getByText('Choose a Session to inspect its tools', { exact: true }).isVisible()).toBe(true)
    const choose = async (id: SessionId): Promise<void> => {
      await panel.getByRole('button', { name: /Choose Session|capabilities-/ }).click()
      await page.getByRole('menuitem', { name: new RegExp(id + '$') }).click()
    }
    await choose(alpha)
    const direct = panel.getByRole('region', { name: 'Direct calls', exact: true })
    await direct.getByText('alpha_session_only', { exact: true }).waitFor()
    expect(await direct.getByText('beta_session_only', { exact: true }).count()).toBe(0)
    expect(await direct.getByText('read', { exact: true }).count()).toBe(0)
    await panel.getByRole('region', { name: 'Filtered by preset restrictions', exact: true }).getByText('read', { exact: true }).waitFor()
    expect(await panel.locator('dd').first().innerText()).toBe('standard')
    expect(await panel.getByText('Native tool calls', { exact: true }).isVisible()).toBe(true)
    remove()
    await panel.getByRole('button', { name: 'Check capabilities again', exact: true }).click()
    await expect.poll(() => panel.getByText('alpha_session_only', { exact: true }).count()).toBe(0)
    await choose(beta)
    await panel.getByRole('region', { name: 'Calls inside run_code', exact: true }).getByText('beta_session_only', { exact: true }).waitFor()
    expect(await direct.getByText('run_code', { exact: true }).isVisible()).toBe(true)
    expect(await panel.getByText('PTC runtime available', { exact: true }).isVisible()).toBe(true)
    expect(await panel.getByText('alpha_session_only', { exact: true }).count()).toBe(0)
    await choose(cold)
    await panel.getByRole('alert').getByText('Session capabilities unavailable. Select a live Session or check again.', { exact: true }).waitFor()
    expect(await panel.locator('code').count()).toBe(0)
    expect(host.ctx.agents.get(cold)).toBeUndefined()
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  } finally {
    try { await browser?.close() } finally {
      await scaffold?.close()
    }
  }
})
