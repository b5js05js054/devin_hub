/** Keyless Web and CLI runs on recorded conversations in separate, explicitly selected profiles. */
import { execFile } from 'node:child_process'
import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type { RemoteAccessBinding } from '@deepseek-ai/dsh-api-remote-access'
import type { PeerId, PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { launchWebScaffold, seedSession, webSnapshotMode } from '../scaffold.ts'
import { newEnglishPage, REPO_ROOT } from '../support.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { 'insights-reader': { readonly kind: 'insights-reader' } }
}

const fixture = new URL('../../../../snapshots/web/fresh-round-trip/session.v3.jsonl', import.meta.url)
const bundle = '@deepseek-ai/dsh-experimental-session-search'
const directory = join(REPO_ROOT, 'packages/experimental/session-search')
const exec = promisify(execFile)

function recording(raw: string, marker: string, usage?: { inputTokens: number; outputTokens: number }): string {
  return raw.trim().split(/\r?\n/).map((line) => {
    const event = JSON.parse(line.replaceAll('echo WEB_E2E_OK', 'echo PrivateToolArgumentCanary'))
    if (event.type === 'user/message' && event.data.source.kind === 'user') {
      event.data.content = [{ type: 'text', text: 'Meeting notes ' + marker + ' with full visible details.' }]
    }
    if (event.type === 'assistant/message') {
      for (const block of event.data.message.content) {
        if (block.type === 'reasoning') block.text = 'PrivateReasoningCanary'
      }
      event.data.stream = event.data.stream.filter((record: { chunk?: { type: string } }) => record.chunk?.type !== 'usage')
      if (usage) event.data.usage = { ...usage, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: usage.inputTokens + usage.outputTokens }
      else delete event.data.usage
    }
    return JSON.stringify(event)
  }).join('\n')
}

async function selectSession(page: Page, id: string): Promise<void> {
  const group = page.getByRole('treeitem').first()
  await group.waitFor()
  if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  await page.locator('[data-row-key="session:' + id + '"]').click()
}

it.skipIf(webSnapshotMode() === 'record')('loads reports and located messages through Chromium and the dsh CLI profile', async () => {
  const host = await launchWebScaffold({ extraOverlayPath: join(import.meta.dirname, 'prices.overlay.yml'), profile: { packages: [{ dir: directory }] } })
  try {
    const { ctx, workspaceCwd, harnessHome, persistenceRoot } = host
    const raw = await readFile(fixture, 'utf8')
    const anchor = await seedSession(host, recording(raw, 'AnchorCanary', { inputTokens: 4, outputTokens: 2 }), 'insights-anchor')
    const other = await seedSession(host, recording(raw, 'CrossSessionCanary'), 'insights-match')
    const foreign = await seedSession({ ...host, workspaceCwd: dirname(workspaceCwd) }, recording(raw, 'CrossSessionCanary'), 'insights-foreign')
    const path = join(harnessHome, 'profiles/scaffold/message-search.sqlite')
    const signal = new AbortController().signal
    expect(await ctx.sessionController.search({ sessionId: anchor, query: 'Canary' }, signal)).toEqual({ disabled: true, items: [], hasMore: false })
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    const day = await ctx.sessionController.usageReport({ sessionId: anchor, groupBy: 'day' }, signal)
    const whole = await ctx.sessionController.usageReport({ sessionId: anchor, groupBy: 'project', scope: 'all-projects' }, signal)
    expect(day.rows).toMatchObject([{ label: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), knownTokens: 12, unknownTurns: 1 }])
    expect(whole.sessionCount).toBe(3)
    expect(whole.rows).toMatchObject([{ label: workspaceCwd, knownTokens: 12 }, { label: dirname(workspaceCwd), knownTokens: null }])
    expect(await ctx.pluginManager.setBundleEnabled(bundle, true)).toMatchObject({ application: 'applied' })
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      await page.goto(host.authenticatedUrl)
      await selectSession(page, anchor)
      await page.getByRole('button', { name: 'Session usage', exact: true }).click()
      const report = page.getByRole('dialog', { name: 'Session usage' })
      await report.getByText('Provider charge unknown', { exact: true }).waitFor()
      const fields = await report.locator('dl').first().locator('div').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [
        node.querySelector('dt')?.textContent, node.querySelector('dd')?.textContent,
      ])))
      expect(fields).toMatchInlineSnapshot(
        `
        {
          "Estimated subtotal (USD)": "0.000016",
          "Reported tokens": "12",
          "Reported turns": "1",
          "Turns without a complete price": "1",
          "Turns without usage": "1",
        }
      `
      )
      await report.getByText('Rate versions', { exact: true }).click()
      await report.getByText('deepseek-official/deepseek-v4-flash · fixture-2026', { exact: true }).waitFor()
      await report.getByText('Estimated subtotal (USD) 0.000016', { exact: true }).waitFor()
      await report.getByLabel('Group by').selectOption('model')
      await report.getByRole('heading', { name: 'deepseek-official/deepseek-v4-flash' }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Search sessions', exact: true }).click()
      await page.getByPlaceholder('Search session names').fill('CrossSessionCanary')
      const results = page.getByRole('tree', { name: 'Search results' })
      const hit = results.getByRole('treeitem')
      await hit.filter({ hasText: 'CrossSessionCanary' }).waitFor()
      expect(await hit.count()).toBe(1)
      const preview = hit.getByRole('button', { name: 'View matched message' })
      await preview.focus()
      await page.keyboard.press('Enter')
      const match = page.getByRole('dialog', { name: 'Matched message' })
      await match.getByText('Meeting notes CrossSessionCanary with full visible details.', { exact: true }).waitFor()
      await match.getByText(/User · Message #/).waitFor()
      await page.keyboard.press('Escape')
      await hit.focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => page.getByPlaceholder('Search session names').inputValue()).toBe('')
      expect(await match.count()).toBe(0)
      for (const query of ['PrivateReasoningCanary', 'PrivateToolArgumentCanary']) {
        expect((await ctx.sessionController.search({ sessionId: anchor, query }, signal)).items).toEqual([])
      }
      const { items } = await ctx.sessionController.search({ sessionId: anchor, query: 'CrossSessionCanary', role: 'user' }, signal)
      const seq = items[0]?.seq
      expect(seq).toBeTypeOf('number')
      expect((await ctx.sessionController.search({ sessionId: anchor, query: 'CrossSessionCanary', role: 'assistant' }, signal)).items).toEqual([])
      expect((await ctx.sessionController.search({ sessionId: anchor, query: 'CrossSessionCanary', from: Date.UTC(2099, 0, 1) }, signal)).items).toEqual([])
      await expect(stat(path)).resolves.toBeDefined()
      const profile = join(harnessHome, 'profiles/insights')
      const installed = join(profile, 'node_modules/@deepseek-ai/dsh-experimental-session-search')
      await mkdir(dirname(installed), { recursive: true })
      await symlink(directory, installed, 'junction')
      await writeFile(join(profile, 'package.json'), JSON.stringify({ private: true, name: 'insights-e2e-profile', dependencies: { [bundle]: 'file:' + directory }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', bundle] } } }))
      await writeFile(join(profile, 'cordis.patch.yml'), JSON.stringify([{ id: 'session-persistence-jsonl', config: { root: persistenceRoot } }]))
      const cli = async (...args: string[]): Promise<string> => {
        const { stdout } = await exec(process.execPath, [join(REPO_ROOT, 'apps/cli/lib/bin.js'), '--profile', 'insights', '--patch', join(directory, 'cli.patch.yml'), ...args], {
          cwd: workspaceCwd, timeout: 45_000, env: { ...process.env, DSH_HOME: harnessHome, DSH_TELEMETRY_DISABLED: '1', DEEPSEEK_API_KEY: '' },
        })
        return stdout.trim().split(/\r?\n/).at(-1)!
      }
      const usage = JSON.parse(await cli('usage', anchor, '--group', 'project', '--json'))
      expect(usage.rows).toMatchObject([{ knownTokens: 12, reportedTurns: 1, unknownTurns: 1, estimatedUsd: null }])
      expect(usage.providerBilledUsd).toBeNull()
      const search = JSON.parse(await cli('search', anchor, 'CrossSessionCanary', '--role', 'user', '--json'))
      expect(search.items).toMatchObject([{ sessionId: other, seq }])
      expect(JSON.parse(await cli('read', anchor, other, String(seq), '--json')).text).toBe('Meeting notes CrossSessionCanary with full visible details.')
      expect(await cli('rebuild', anchor, '--lang', 'zh')).toBe('消息索引已重建。')
      const removable = await seedSession(host, recording(raw, 'RemovableCanary'), 'insights-removable')
      const actions = ['session/search', 'session/readSearchMatch'] as const
      const binding = (id: SessionId): RemoteAccessBinding => ({ role: { name: 'insights:reader', resource: 'session', actions }, resource: { kind: 'session', id } })
      const grants: RemoteAccessBinding[] = [{ role: { name: 'insights:searcher', resource: 'global', actions }, resource: { kind: 'global' } }, binding(anchor), binding(removable), binding(foreign)]
      const release = ctx.remoteAccess.registerPolicy('insights-reader', { bindings: () => grants })
      const peer: PeerScope = { id: 'insights-guest' as PeerId, ctx, principal: { kind: 'insights-reader' }, interactions: 'answer', signal, dispose: async () => {} }
      const call = (method: string, request: object) => ctx.typertGateway.invoke({ peer, namespace: 'session', method, args: { request } })
      try {
        await expect(call('search', { sessionId: anchor, query: 'RemovableCanary' })).resolves.toMatchObject({ items: [{ sessionId: removable, seq }] })
        const read = (targetId: SessionId) => call('readSearchMatch', { sessionId: anchor, targetId, seq })
        await expect(read(removable)).resolves.toContain('RemovableCanary')
        await expect(read(foreign)).rejects.toMatchObject({ code: 'gateway/bad-request' })
        grants.splice(2, 1)
        await expect(read(removable)).rejects.toMatchObject({ code: 'gateway/bad-request' })
        await expect(call('search', { sessionId: anchor, query: 'RemovableCanary' })).resolves.toMatchObject({ items: [] })
        grants.push(binding(removable))
        expect(await ctx.workspaceRegistry.deleteSession(removable)).toBe(true)
        await expect(read(removable)).rejects.toMatchObject({ code: 'gateway/bad-request' })
        await expect(call('search', { sessionId: anchor, query: 'RemovableCanary' })).resolves.toMatchObject({ items: [] })
      } finally { release() }
      using observed = await ctx.sessionQuery.observeSession(anchor, { signal, projectionMode: 'none' })
      const child = ctx.sessions.create(undefined, {
        meta: { cwd: workspaceCwd, parentSession: anchor, origin: 'subagent', delegationDepth: 1 },
        seed: observed.events,
      })
      child.append('subagent/descriptor', { version: 3, mode: 'one-shot', provider: 'spawn', label: 'expert:reviewer' })
      const byExpert = await ctx.sessionController.usageReport({ sessionId: anchor, groupBy: 'expert' }, signal)
      expect(byExpert.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ label: 'reviewer', knownTokens: 12, reportedTurns: 1 }),
        expect.objectContaining({ label: null, knownTokens: 12, unknownTurns: 1 }),
      ]))
    } finally { await browser.close() }
    expect(await ctx.pluginManager.setBundleEnabled(bundle, false)).toMatchObject({ application: 'applied' })
    expect((await ctx.sessionController.search({ sessionId: anchor, query: 'CrossSessionCanary' }, signal)).disabled).toBe(true)
  } finally { await host.close() }
}, 240_000)
