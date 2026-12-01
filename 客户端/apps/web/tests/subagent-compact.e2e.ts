/** Submit the built-in compact command through the assembled Web child composer. */
import { chromium, type Browser } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { CommandExecution } from '@deepseek-ai/dsh-commands/types'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { launchWebScaffold, readPersistedEvents, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, writeComposerDraft } from './support.ts'

const PROVIDER = 'child-compact-test'
const MODEL = 'test'
const LABEL = 'design review'

/** Deterministic chat and summary responses for the assembled host. */
class SummaryAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  override async listModels(provider: string) { return [{ provider, id: MODEL, name: MODEL }] }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const text = options.purpose === 'compaction' ? 'Keep the red switches.' : 'Reviewed.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it.skipIf(webSnapshotMode() === 'record')('compacts the addressed child from its composer and displays its own checkpoint', async () => {
  const scaffold = await launchWebScaffold()
  let browser: Browser | undefined
  try {
    const adapter = new SummaryAdapter()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], adapter), 'Web subagent compaction test model')
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: MODEL })
    browser = await chromium.launch()
    const page = await newEnglishPage(browser)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const parent = scaffold.ctx.agents.roots()[0]
    if (parent === undefined) throw new Error('The workspace has no parent Agent')
    const input = page.locator('[data-composer-input][contenteditable="true"]').first()
    const settled = scaffold.whenTurnSettled()
    await writeComposerDraft(page, input, 'Review the design.')
    await input.press('Enter')
    expect(await settled).toBe(parent.id)
    const child = await scaffold.ctx.subagents.startActivation({
      delivery: 'caller', provider: 'spawn', label: LABEL, signal: new AbortController().signal,
      request: { parent, prompt: [{ type: 'text', text: 'Keep the red switches. '.repeat(100) }] },
    })
    await child.result
    await expect.poll(() => scaffold.ctx.agents.get(child.childId)).toBeUndefined()
    const history = await readPersistedEvents(scaffold, child.childId)
    await page.getByRole('button', { name: /1 subagent/ }).hover()
    await page.getByRole('treeitem', { name: new RegExp(LABEL) }).click()
    await page.getByRole('navigation', { name: 'Session hierarchy' }).getByRole('button', { name: `Switch subagent: ${LABEL}` }).waitFor()
    await page.getByText(/^Keep the red switches\. Keep the red switches/).waitFor()
    await writeComposerDraft(page, input, '/compact')
    await expect.poll(() => input.innerText()).toBe('/compact')
    const [response] = await Promise.all([
      page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/session/compactSubagent'),
      input.press('Enter'),
    ])
    const receipt = await response.json() as { result: { ok: boolean; value?: CommandExecution } }
    expect(receipt.result.ok).toBe(true)
    const execution = receipt.result.value
    if (execution?.result.kind !== 'success') throw new Error(`Child compaction failed: ${JSON.stringify(receipt.result)}`)
    const { commandId, result: { sourceEventSeq } } = execution
    expect(sourceEventSeq).toBeTypeOf('number')
    const marker = page.getByRole('button', { name: /compact Compacted \d+ history items/ })
    await marker.click({ timeout: 10_000 })
    await page.getByText('Keep the red switches.', { exact: true }).waitFor({ timeout: 10_000 })
    const appended = (await readPersistedEvents(scaffold, child.childId)).slice(history.length)
    expect(appended.find(event => event.seq === sourceEventSeq)?.type).toBe('compaction/summary')
    expect(appended.some(event => event.type === 'command/done' && event.data.commandId === commandId)).toBe(true)
    expect(appended.some(event => event.type === 'turn/start')).toBe(false)
    expect(adapter.requests.filter(call => call.purpose === 'compaction').map(call => call.sessionId)).toEqual([child.childId])
  } finally {
    try { await browser?.close() } finally { await scaffold.close() }
  }
})
