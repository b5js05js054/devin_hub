// Keyless recovery through the shipped renderer, durable Session and live Host services.
import { readFile } from 'node:fs/promises'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-goal'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-schedule'
import { launchWebScaffold, seedSession, watchConsole, webSnapshotMode } from '../scaffold.ts'
import { newEnglishPage } from '../support.ts'

const fixture = new URL('../../../../snapshots/web/fresh-round-trip/session.v3.jsonl', import.meta.url)
const goalFixture = new URL('../../../../snapshots/web/goal-multi-turn-actions/session.v3.jsonl', import.meta.url)

/** Select a Session using the workspace tree's actual row. */
async function selectSession(page: Page, id: string) {
  const group = page.getByRole('treeitem').first()
  await group.waitFor()
  if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  await page.locator(`[data-row-key="session:${id}"]`).click()
}

async function openRecovery(page: Page, title = 'Activity and recovery', expand = 'Open right sidebar') {
  const recovery = page.getByRole('region', { name: title, exact: true })
  if (await recovery.isVisible()) return recovery
  const toggle = page.getByRole('button', { name: expand, exact: true })
  if (await toggle.isVisible()) await toggle.click()
  const guide = page.getByRole('button', { name: title, exact: true })
  await guide.focus()
  await page.keyboard.press('Enter')
  await recovery.waitFor()
  return recovery
}

it.skipIf(webSnapshotMode() === 'record')('restores session-specific activity and task detail and waits for explicit goal authorization', async () => {
  // Resume the recorded goal at a clean end of turn, before its later completion.
  const events = (await readFile(goalFixture, 'utf8')).trim().split(/\r?\n/)
  const turnEnd = events.findIndex(line => JSON.parse(line).type === 'turn/end')
  expect(turnEnd).toBeGreaterThan(0)
  const host = await launchWebScaffold()
  try {
    const id = await seedSession(host, events.slice(0, turnEnd + 1).join('\n'), 'recovery-first')
    const other = await seedSession(host, await readFile(fixture, 'utf8'), 'recovery-other')
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const errors = watchConsole(page)
      await page.goto(host.authenticatedUrl)
      await selectSession(page, id)
      await expect.poll(() => host.ctx.agents.get(id)).toBeDefined()
      const agent = host.ctx.agents.get(id)!
      const turns = () => agent.session.snapshotEvents().filter(event => event.type === 'turn/start').length
      const before = turns()
      const goal = host.ctx.goals.get(agent)!
      expect(goal).toMatchObject({ phase: 'active', activation: 'disarmed' })
      const reminder = await host.ctx.schedule.create(id, { title: 'Review local notes', prompt: 'Read the notes', at: '2099-10-08T14:00:00.000Z' })
      await host.ctx.schedule.create(other, { title: 'Other session reminder', prompt: 'Review other notes', after_seconds: 86400 })
      // A real registry producer with retained output and an explicitly handled outcome.
      host.ctx.jobs.start({ kind: 'bash', owner: id, label: 'Inspect local notes', run(job) {
        job.append('Recorded check output')
        return { done: Promise.resolve({ status: 'completed', notifyOwner: false }), cancel() {} }
      } })
      const recovery = await openRecovery(page)
      await recovery.getByText(goal.objective, { exact: true }).waitFor()
      const authorize = recovery.getByRole('button', { name: 'Authorize goal continuation' })
      await authorize.waitFor()
      const taskLink = recovery.getByRole('button', { name: 'Open task details: Review local notes' })
      await taskLink.waitFor()
      expect(await recovery.getByText('Other session reminder').count()).toBe(0)
      await recovery.getByRole('button', { name: /Inspect local notes/ }).click()
      await recovery.getByText('Recorded check output', { exact: true }).waitFor()
      await taskLink.click()
      const detail = page.getByRole('complementary', { name: 'Task details' })
      const taskName = detail.getByRole('textbox', { name: 'Automation task name' })
      await expect.poll(() => taskName.inputValue()).toBe(reminder.title)
      await page.reload()
      await expect.poll(() => taskName.inputValue()).toBe(reminder.title)
      await page.locator('[data-dockkit-tab]').filter({ hasText: 'Activity and recovery' }).click()
      await authorize.waitFor()
      await selectSession(page, other)
      const otherRecovery = await openRecovery(page)
      await otherRecovery.getByRole('button', { name: 'Open task details: Other session reminder' }).waitFor()
      expect(await otherRecovery.getByText(reminder.title, { exact: true }).count()).toBe(0)
      expect(await otherRecovery.getByText(goal.objective, { exact: true }).count()).toBe(0)
      expect(await otherRecovery.getByText('Inspect local notes', { exact: true }).count()).toBe(0)
      await selectSession(page, id)
      await authorize.waitFor()
      expect(host.ctx.goals.get(agent)).toMatchObject({ activation: 'disarmed', revision: goal.revision })
      expect(turns()).toBe(before)
      await authorize.click()
      await expect.poll(() => agent.session.snapshotEvents().some(event => event.type === 'goal/change' && event.data.operation === 'resume')).toBe(true)
      expect(errors.pageErrors).toEqual([])
    } finally {
      await browser.close()
    }
  } finally {
    await host.close()
  }
})

it.skipIf(webSnapshotMode() === 'record')('presents the empty recovery page in Chinese through the keyboard', async () => {
  const host = await launchWebScaffold()
  try {
    const id = await seedSession(host, await readFile(fixture, 'utf8'), 'recovery-zh')
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
      await page.goto(host.authenticatedUrl)
      await selectSession(page, id)
      const region = await openRecovery(page, '活动与恢复', '打开右侧边栏')
      await region.getByText('此会话没有目标。', { exact: true }).waitFor()
      await region.getByText('此会话没有保留的提醒。', { exact: true }).waitFor()
      expect(await region.ariaSnapshot()).toMatchSnapshot()
      const due = await host.ctx.schedule.create(id, { title: '核对交班记录', prompt: '检查交班记录', after_seconds: 1 })
      await expect.poll(async () => (await host.ctx.schedule.catalog()).find(task => task.id === due.id)?.status, { timeout: 15_000 }).toBe('inactive')
      const row = region.getByRole('listitem').filter({ hasText: due.title })
      await row.getByText('提醒已停用', { exact: true }).waitFor()
      await row.getByText(/最近于 .* 投递至收件箱/).waitFor()
      expect(await row.getByText(/已完成/).count()).toBe(0)
    } finally {
      await browser.close()
    }
  } finally {
    await host.close()
  }
})
