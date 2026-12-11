/** Session auto-resume through the installed Web profile, live plugin selection, and browser Remote. */
import { chromium } from 'playwright'
import { expect, it, onTestFailed } from 'vitest'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { MockAdapter, textResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { autoResumeDomain } from '../../../packages/experimental/api-session-auto-resume/src/domain.ts'
import { launchWebScaffold, readPersistedEvents, seedSession, watchConsole } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const PROVIDER = 'session-recovery-test'
const TITLE = 'Release notes draft'
const REPLY = 'The recovery card is ready.'
const INTERRUPTED = [
  { type: 'session', version: SESSION_FORMAT_VERSION, id: '{{session:1}}', createdAt: 0, isSeeded: false, cwd: '{{cwd}}', delegationDepth: 0 },
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'step/start', data: { turn: 1, step: 1 } },
  { type: 'system/message', surfaceOp: 'append', data: { turn: 1, step: 1, message: {
    id: '{{message:1}}', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: '' }],
  } } },
  { type: 'user/message', surfaceOp: 'append', data: {
    id: '{{message:2}}', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Draft the release notes.' }],
  } },
  { type: 'session/title', data: { title: TITLE, messageSeqs: [3], source: { kind: 'fallback' } } },
  { type: 'step/end', data: { turn: 1, step: 1 } },
  { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'disposed' } } } },
].map(record => JSON.stringify(record)).join('\n') + '\n'

it('offers a disabled bundle, asks after a short-lived Host, and continues the selected Session once', async () => {
  const scaffold = await launchWebScaffold()
  try {
    const sessionId = await seedSession(scaffold, INTERRUPTED, 'session-auto-resume-acceptance', 'standard')
    const adapter = new MockAdapter([textResponse(REPLY)])
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], adapter))
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: 'mock' })
    const domain = await scaffold.ctx.storageDomain.open(autoResumeDomain)
    try {
      await domain.table('running').put(sessionId, { title: TITLE })
      await domain.global.set({ settled: false })
    } finally {
      await domain.close()
    }

    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      onTestFailed(() => saveFailureShot(page, 'web-e2e-session-auto-resume'))
      const tripwire = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      const panel = page.locator('[data-plugin-panel]')
      const card = page.getByRole('region', { name: 'Session recovery' })
      await page.getByRole('button', { name: 'Plugins', exact: true }).click()
      await panel.getByRole('button', { name: 'More', exact: true }).click()
      await panel.getByRole('button', { name: 'View Session auto-resume', exact: true }).click()
      await panel.getByRole('region', { name: 'How recovery works' }).waitFor()
      const toggle = panel.getByRole('switch', { name: 'Enable Session auto-resume', exact: true })
      await toggle.waitFor()
      expect(await toggle.getAttribute('aria-checked')).toBe('false')
      expect(await card.count()).toBe(0)
      await toggle.click()
      await card.getByRole('heading', { name: '1 session was interrupted by a restart' }).waitFor({ timeout: 30_000 })
      expect(adapter.requests).toHaveLength(0)
      const settled = scaffold.whenTurnSettled()
      await card.getByRole('button', { name: 'Continue selected (1)' }).click()
      expect(await settled).toBe(sessionId)
      await card.getByRole('heading', { name: 'Continued 1 session' }).waitFor()
      expect(adapter.requests).toHaveLength(1)

      const events = await readPersistedEvents(scaffold, sessionId)
      expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'session-auto-resume')).toHaveLength(1)
      expect(events.filter(event => event.type === 'turn/end').at(-1)).toMatchObject({ data: { reason: { kind: 'completed' } } })
      await page.reload({ waitUntil: 'load' })
      await card.getByRole('heading', { name: 'Continued 1 session' }).waitFor()
      await card.getByRole('button', { name: 'Close', exact: true }).click()
      await card.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'Plugins', exact: true }).click()
      await toggle.waitFor()
      expect(await toggle.getAttribute('aria-checked')).toBe('true')
      await toggle.click()
      await expect.poll(() => scaffold.ctx.get('sessionAutoResume'), { timeout: 15_000 }).toBeUndefined()
      await panel.getByRole('button', { name: 'More', exact: true }).click()
      await toggle.waitFor()
      expect(await toggle.getAttribute('aria-checked')).toBe('false')
      expect(await card.count()).toBe(0)
      expect(adapter.requests).toHaveLength(1)
      expect(tripwire.pageErrors).toEqual([])
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
})
