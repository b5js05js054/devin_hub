/** Provider-owned expert identity through actual summon, job, local child, HTTP resources, and shipped Web slots. */
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFailed, onTestFinished, vi } from 'vitest'
import { LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-tools'
import { acknowledgeReloadConnectionLoss, compareOrRefreshGolden, launchWebScaffold, readPersistedEvents, watchConsole, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const BUNDLE = 'bailan-expert-orchestrator'
const PROVIDER = 'expert-identity-fixture'
const CALL = ToolCallId('identity-summon')

function* reply(text: string): Generator<StreamChunk> {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

class IdentityModel extends LlmAdapter {
  parentId: SessionId | undefined
  private readonly issued = new Set<SessionId>()
  readonly release = Promise.withResolvers<undefined>()
  override async listModels(provider: string) { return [{ provider, id: 'identity', name: 'Local identity fixture' }] }
  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    const id = request.sessionId
    if (id === undefined) throw new Error('Identity acceptance model requires a Session id')
    if (id !== this.parentId) {
      await this.release.promise
      request.signal?.throwIfAborted()
      yield* reply('IDENTITY_CHILD_DONE')
      return
    }
    if (!this.issued.has(id)) {
      this.issued.add(id)
      const block = { type: 'tool-call' as const, id: CALL, name: 'summon_expert', arguments: JSON.stringify({
        expert: 'backend-engineer', task: 'Read the supplied identity fixture and reply IDENTITY_CHILD_DONE. Do not run tools.',
        readOnly: true, background: true,
      }) }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: CALL, name: block.name, argumentsDelta: block.arguments }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield* reply('IDENTITY_PARENT_READY')
  }
}

it('shows the resolved expert source for the live child, background job, and retained history without inferring a label', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-expert-identity-web-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, '.claude'))
  onTestFinished(() => { vi.unstubAllEnvs() })
  const bundle = join(root, BUNDLE)
  await cp(fileURLToPath(new URL('../../desktop/bundled-plugins/bailan-expert-orchestrator', import.meta.url)), bundle, { recursive: true })
  const modules = join(root, 'node_modules')
  await mkdir(join(modules, '@deepseek-ai'), { recursive: true })
  const link = process.platform === 'win32' ? 'junction' : 'dir'
  const require = createRequire(new URL('../../../package.json', import.meta.url))
  for (const [name, source] of [
    ['@deepseek-ai/cordis', '../../../vendor/cordis/'],
    ['@deepseek-ai/dsh-tools', '../../../packages/core/tools/'],
    ['@deepseek-ai/dsh-typert-protocol', '../../../packages/typert/protocol/'],
    ['@deepseek-ai/dsh-storage-domain', '../../../packages/storage/storage-domain/'],
    ['@deepseek-ai/schemastery', '../../../vendor/schemastery/'],
  ] as const) await symlink(fileURLToPath(new URL(source, import.meta.url)), join(modules, name), link)
  for (const name of ['js-yaml', 'zod']) {
    await symlink(dirname(require.resolve(name + '/package.json')), join(modules, name), link)
  }
  const overlay = join(root, 'offline.json')
  await writeFile(overlay, JSON.stringify([
    { id: 'llm-relay', disabled: true }, { id: 'relay-account', config: { apiOrigin: '' } },
    { id: 'media-controller', config: { relayURL: 'http://127.0.0.1:1' } },
  ]))
  const host = await launchWebScaffold({ profile: { packages: [{ dir: bundle, enabled: true }] },
    agentPresets: { default: 'expert-orchestrator' }, toolsMode: 'native', extraOverlayPath: overlay })
  onTestFinished(() => host.close())
  const model = new IdentityModel()
  onTestFinished(() => { model.release.resolve(undefined) })
  host.ctx.effect(() => host.ctx.llm.registerAdapter([PROVIDER], model))
  await host.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: 'identity' })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  onTestFailed(() => saveFailureShot(page, 'web-expert-identity'))
  const tripwire = watchConsole(page)
  await page.goto(host.authenticatedUrl, { waitUntil: 'load' })
  await connectFreshWorkspace(page, host.workspaceCwd)
  const parent = host.ctx.agents.roots()[0]
  if (parent === undefined) throw new Error('Workspace has no parent Agent')
  model.parentId = parent.id
  const directory = join(host.workspaceCwd, 'workspace', '.dsh', 'experts')
  await mkdir(directory, { recursive: true })
  const definition = join(directory, 'identity-reviewer.md')
  await writeFile(definition, ['---', 'name: backend-engineer', 'title: Identity reviewer original', '---',
    'Read only the supplied task. Do not run tools.', ''].join(String.fromCharCode(10)))
  await expect.poll(() => host.ctx.tools.schemas(parent).some(tool => tool.name === 'summon_expert'), { timeout: 15_000 }).toBe(true)
  const input = page.locator('[data-composer-input]').first()
  await input.fill('Start the identity review expert')
  await input.press('Enter')
  const job = () => host.ctx.jobs.list(parent.id).find(item => item.kind === 'expert')
  await expect.poll(() => job()?.id, { timeout: 30_000 }).toBeDefined()
  const jobId = job()?.id
  if (jobId === undefined) throw new Error('Summon published no expert job')
  await expect.poll(() => parent.session.snapshotEvents().some(event => event.type === 'subagent/catalog'), { timeout: 30_000 }).toBe(true)
  const event = parent.session.snapshotEvents().find(event => event.type === 'subagent/catalog')
  if (event?.type !== 'subagent/catalog') throw new Error('Summon published no child catalog entry')
  const childId = event.data.childId
  const catalogTrigger = page.getByRole('button', { name: /subagent(?:s)?(?: running)?$/ }).first()
  await catalogTrigger.click()
  const tree = page.getByRole('tree', { name: 'Subagent sessions', exact: true })
  const identity = tree.locator('[data-delegation-identity][data-child-session-id="' + childId + '"]')
  await identity.locator('[data-expert-child-id="' + childId + '"]').waitFor({ timeout: 10_000 })
  expect(await identity.innerText()).toContain('.file-layer/identity-reviewer.md')
  expect(await identity.innerText()).toContain('backend-engineer')
  const catalogText = await identity.innerText()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /background job/ }).first().click()
  const jobs = page.getByRole('list', { name: 'Background jobs', exact: true })
  const jobIdentity = jobs.locator('[data-delegation-identity][data-job-id="' + jobId + '"]')
  await jobIdentity.locator('[data-expert-child-id="' + childId + '"]').waitFor({ timeout: 10_000 })
  expect(await jobIdentity.innerText()).toContain('.file-layer/identity-reviewer.md')
  const jobText = await jobIdentity.innerText()
  await page.keyboard.press('Escape')
  const ordinary = await host.ctx.subagents.startActivation({ provider: 'spawn', delivery: 'caller',
    label: 'expert:backend-engineer', signal: new AbortController().signal,
    request: { parent, prompt: [{ type: 'text', text: 'This is an ordinary child, not a summoned expert.' }] } })
  onTestFinished(() => { model.release.resolve(undefined); return ordinary.dispose() })
  await catalogTrigger.click()
  const unknown = tree.locator('[data-delegation-identity][data-child-session-id="' + ordinary.childId + '"]')
  await unknown.getByText('Identity unknown', { exact: true }).waitFor()
  expect(await unknown.locator('[data-expert-child-id]').count()).toBe(0)
  const unknownText = await unknown.innerText()
  await tree.getByRole('treeitem').filter({ has: page.locator('[data-delegation-identity][data-child-session-id="' + childId + '"]') }).click()
  await page.locator('[data-conversation-session="' + childId + '"]').waitFor()
  const header = page.locator('[data-delegation-identity][data-child-session-id="' + childId + '"]').first()
  await header.locator('[data-expert-child-id="' + childId + '"]').waitFor()
  await writeFile(definition, ['---', 'name: backend-engineer', 'title: Changed after launch', '---',
    'A different current definition.', ''].join(String.fromCharCode(10)))
  model.release.resolve(undefined)
  await ordinary.result
  await expect.poll(() => job()?.status, { timeout: 30_000 }).toBe('completed')
  const warningStart = tripwire.warnings.length
  await page.reload({ waitUntil: 'load' })
  await header.locator('[data-expert-child-id="' + childId + '"]').waitFor()
  expect(await header.innerText()).toContain('.file-layer/identity-reviewer.md')
  expect(await header.innerText()).toContain('Identity reviewer original')
  expect(await header.innerText()).not.toContain('Changed after launch')
  const golden = fileURLToPath(new URL('./expected/expert-identity/annotations.expected.md', import.meta.url))
  await mkdir(dirname(golden), { recursive: true })
  await compareOrRefreshGolden(golden, ['# Expert identity annotations', '', 'Catalog: ' + catalogText,
    'Background job: ' + jobText, 'Ordinary child: ' + unknownText, 'Retained child: ' + await header.innerText()].join(String.fromCharCode(10)), webSnapshotMode())
  acknowledgeReloadConnectionLoss(tripwire, warningStart)
  const events = await readPersistedEvents(host, childId)
  expect(events.some(item => item.type === 'assistant/message' && JSON.stringify(item.data.message).includes('IDENTITY_CHILD_DONE'))).toBe(true)
  expect(tripwire.pageErrors).toEqual([])
  expect(tripwire.warnings).toEqual([])
}, 180_000)
