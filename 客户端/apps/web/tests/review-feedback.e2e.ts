/** Artifact feedback through shipped Client factories, HTTP admission, durable queues, and real Agent execution. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Locator } from 'playwright'
import { expect, it, onTestFailed } from 'vitest'
import { ToolCallId, type StreamChunk, type ToolCallBlock } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import type { SessionPromptRequest } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-workspace-changes'
import type {} from '@deepseek-ai/dsh-user-questions'
import { launchWebScaffold, readPersistedEvents, seedSession, watchConsole, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/lifecycle-chrome/session.v3.jsonl', import.meta.url))
const PNG = fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url))

function reply(text: string): ReplayEntry {
  return { kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] }
}

function artifactCalls(): ReplayEntry {
  const calls: ToolCallBlock[] = [
    { type: 'tool-call', id: ToolCallId('feedback-write'), name: 'write', arguments: JSON.stringify({ file_path: 'review.txt', content: 'after review\n' }) },
    { type: 'tool-call', id: ToolCallId('feedback-present'), name: 'present', arguments: JSON.stringify({ files: [{ path: 'shot.png', description: 'Review screenshot' }] }) },
  ]
  const chunks: StreamChunk[] = calls.flatMap((block, index) => [
    { type: 'block-start', index, blockType: 'tool-call' },
    { type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: block.arguments },
    { type: 'block-end', index, block },
  ])
  chunks.push({ type: 'finish', reason: { kind: 'tool-calls' } })
  return { kind: 'chunks', chunks }
}

async function enterFeedback(form: Locator, comment: string): Promise<void> {
  await form.getByRole('textbox', { name: 'Artifact location or identifier', exact: true }).fill('line 1 / center')
  await form.getByRole('textbox', { name: 'Review comment', exact: true }).fill(comment)
}

it('queues plan, diff and displayed screenshot feedback only to their originating Session and then executes each message', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-review-feedback-'))
  let scaffold: WebScaffold | undefined
  let browser: Browser | undefined
  const release = Promise.withResolvers<undefined>()
  const streamReady = Promise.withResolvers<undefined>()
  const reviewController = new AbortController()
  let reviewOutcome: Promise<unknown> | undefined
  try {
    const override = join(root, 'replay.override.json')
    await writeFile(override, JSON.stringify([artifactCalls(), reply('ARTIFACTS_READY'), reply('ACTIVE_DONE'),
      reply('PLAN_FEEDBACK_EXECUTED'), reply('DIFF_FEEDBACK_EXECUTED'), reply('IMAGE_FEEDBACK_EXECUTED')]))
    scaffold = await launchWebScaffold({
      replayFixture: FIXTURE, replayOverride: override, compareReplaySession: false, developerTools: true,
      replayProviders: [{ id: 'deepseek-official', models: [{ id: 'deepseek-v4-flash', inputModalities: ['text', 'image'] }] }],
      extraOverlayPath: fileURLToPath(new URL('./changed-files-turn.overlay.yml', import.meta.url)),
    })
    const host = scaffold
    const other = await seedSession(host, await readFile(FIXTURE, 'utf8'), 'review-feedback-other', 'standard')
    const cwd = join(host.workspaceCwd, 'workspace')
    await mkdir(cwd, { recursive: true })
    const originalImage = await readFile(PNG)
    await writeFile(join(cwd, 'shot.png'), originalImage)
    let requests = 0
    host.ctx.on('llm/stream', async function* (_options, next) {
      if (++requests === 3) { streamReady.resolve(undefined); await release.promise }
      yield* next()
    }, { prepend: true })
    browser = await chromium.launch()
    const page = await newEnglishPage(browser)
    onTestFailed(() => saveFailureShot(page, 'web-e2e-review-feedback'))
    const tripwire = watchConsole(page)
    await page.goto(host.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, host.workspaceCwd)
    const input = page.locator('[data-composer-input]').first()
    const settled = host.whenTurnSettled()
    await input.fill('Prepare the review artifacts')
    await input.press('Enter')
    const sessionId = await settled
    const agent = host.ctx.agents.get(sessionId)
    if (agent === undefined) throw new Error('review origin has no live Agent')
    await page.getByText('ARTIFACTS_READY', { exact: true }).waitFor()
    const announced = agent.session.snapshotEvents().find(event => event.type === 'workspace/changes')
    if (announced === undefined) throw new Error('real write published no changes')
    expect(host.ctx.workspaceChanges.summary(sessionId, announced.seq)?.files.map(file => file.path)).toContain('review.txt')
    await input.fill('Keep working while I review')
    await input.press('Enter')
    await streamReady.promise
    let decided = false
    reviewOutcome = host.ctx.userQuestions.ask({ agent, signal: reviewController.signal, questions: [{
      id: 'feedback-plan', question: 'Approve this plan?', detail: '# Review plan\n\nKeep approval separate from feedback.',
      options: [{ label: 'Approve' }, { label: 'Keep planning' }], intent: { kind: 'plan-review', approve: 'Approve' },
    }] }).then((value) => { decided = true; return value }, (error: unknown) => ({ error }))
    const plan = page.locator('[data-review-feedback=plan]')
    await plan.waitFor({ state: 'visible' })
    await enterFeedback(plan, 'PLAN_COMMENT: handle the null case')
    await plan.getByRole('button', { name: 'Queue feedback', exact: true }).click()
    await plan.getByText('Feedback queued for the running Session', { exact: true }).waitFor()
    expect(decided).toBe(false)
    expect(await page.locator('[data-plan-review-key]').getByRole('button', { name: 'Approve', exact: true }).isVisible()).toBe(true)
    expect(agent.inbox.nextTurn).toHaveLength(1)
    const card = page.locator('[data-changed-files]').first()
    await card.getByRole('button', { name: 'View changes to review.txt', exact: true }).click()
    const diff = page.locator('[data-review-feedback=diff]')
    await diff.waitFor({ state: 'visible' })
    await enterFeedback(diff, 'DIFF_COMMENT: retain the original header')
    let failOnce = true
    await page.route('**/api/session/prompt', async (route) => {
      if (failOnce) { failOnce = false; await route.abort('failed') } else await route.continue()
    })
    await diff.getByRole('button', { name: 'Queue feedback', exact: true }).click()
    await diff.getByRole('alert').waitFor()
    expect(await diff.getByRole('textbox', { name: 'Review comment', exact: true }).inputValue()).toBe('DIFF_COMMENT: retain the original header')
    expect(agent.inbox.nextTurn).toHaveLength(1)
    await diff.getByRole('button', { name: 'Retry feedback', exact: true }).click()
    await diff.getByText('Feedback queued for the running Session', { exact: true }).waitFor()
    await page.unrouteAll({ behavior: 'wait' })
    expect(agent.inbox.nextTurn).toHaveLength(2)
    await page.getByRole('button', { name: /^Preview .*shot[.]png in sidebar$/ }).click()
    const image = page.getByRole('img', { name: 'Image preview: shot.png', exact: true })
    await image.waitFor({ state: 'visible' })
    expect(await image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0)).toBe(true)
    const screenshot = page.locator('[data-review-feedback=screenshot]')
    await enterFeedback(screenshot, 'IMAGE_COMMENT: fix the clipped label')
    // Refresh to a different valid bitmap; the existing draft still names the first displayed bytes.
    const previousSource = await image.getAttribute('src')
    await writeFile(join(cwd, 'shot.png'), Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
    await expect.poll(() => image.getAttribute('src')).not.toBe(previousSource)
    await screenshot.waitFor({ state: 'visible' })
    expect(await screenshot.getByRole('textbox', { name: 'Review comment', exact: true }).inputValue())
      .toBe('IMAGE_COMMENT: fix the clipped label')
    const [submitted] = await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/api/session/prompt')),
      screenshot.getByRole('button', { name: 'Queue feedback', exact: true }).click(),
    ])
    const wire = submitted.postDataJSON() as { payload: { args: { request: SessionPromptRequest } } }
    expect(wire.payload.args.request).toMatchObject({ sessionId, mode: 'queue' })
    const imagePart = wire.payload.args.request.content.find(part => part.type === 'image')
    expect(imagePart?.type === 'image' && Buffer.from(imagePart.data, 'base64')).toEqual(originalImage)
    await screenshot.getByText('Feedback queued for the running Session', { exact: true }).waitFor()
    expect(agent.inbox.nextTurn).toHaveLength(3)
    const pending = JSON.stringify(agent.inbox.nextTurn)
    expect(pending).toContain(sessionId)
    expect(pending).toContain(`event seq ${announced.seq}, turn 1, file index 0, path review.txt`)
    expect(pending).toContain('Location: line 1 / center')
    expect(pending).not.toContain('base64')
    expect((await readPersistedEvents(host, other)).some(event => JSON.stringify(event).includes('_COMMENT:'))).toBe(false)
    reviewController.abort()
    await reviewOutcome
    release.resolve(undefined)
    await page.getByText('IMAGE_FEEDBACK_EXECUTED', { exact: true }).waitFor({ timeout: 30_000 })
    await expect.poll(() => agent.status, { timeout: 30_000 }).toBe('idle')
    const events = await readPersistedEvents(host, sessionId)
    const delivered = events.filter((event): event is SessionEvent<'user/message'> => event.type === 'user/message'
      && event.data.content.some(part => part.type === 'text' && part.text.includes('_COMMENT:')))
    expect(delivered).toHaveLength(3)
    expect(delivered.map(event => event.data.content.flatMap(part =>
      part.type === 'text' ? [part.text.match(/(PLAN|DIFF|IMAGE)_COMMENT:/)?.[1]] : []))).toEqual([['PLAN'], ['DIFF'], ['IMAGE']])
    expect(agent.inbox.nextTurn).toHaveLength(0)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  } catch (error) {
    console.error('review feedback acceptance failed', error)
    throw error
  } finally {
    reviewController.abort()
    release.resolve(undefined)
    await reviewOutcome
    try { await browser?.close() } finally {
      try { await scaffold?.close() } finally { await rm(root, { recursive: true, force: true }) }
    }
  }
})
