/** The shipped Loader, file tools, IDE Slot and Typert service act on a disposable workspace. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-workspace-changes'
import { launchWebScaffold } from '../scaffold.ts'
import { connectFreshWorkspace, newEnglishPage } from '../support.ts'

it('previews two real tool turns, restores only on confirmation and displays an intervening disk conflict', async () => {
  const scaffold = await launchWebScaffold()
  onTestFinished(() => scaffold.close())
  const executablePath = process.env['DSH_CHECKPOINT_BROWSER']
  const browser = await chromium.launch(executablePath ? { executablePath } : {})
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const cwd = join(scaffold.workspaceCwd, 'workspace')
  const { ctx } = scaffold
  const agent = ctx.agents.list().find(item => item.session.header.cwd === cwd && item.session.header.parentSession === undefined)
  if (!agent) throw new Error('The connected workspace has no originating Session')
  const { session } = agent
  await setSandboxMode(session, 'workspace-write')
  const file = join(cwd, 'draft.txt')
  await writeFile(file, 'start\r\nno final newline')
  const separate = join(cwd, 'first-only.txt')
  await writeFile(separate, '\uFEFFbefore\r\n')
  for (const [index, content] of ['first turn\n', 'second turn'].entries()) {
    const turn = index + 1
    session.append('turn/start', { turn })
    session.append('step/start', { turn, step: 1 })
    const writes = turn === 1 ? [[file, content], [separate, 'after first turn']] as const : [[file, content]] as const
    for (const [path, bytes] of writes) {
      for (const [name, args] of [['read', { file_path: path }], ['write', { file_path: path, content: bytes }]] as const) {
        const result = await ctx.tools.execute({ name, arguments: args, agent, callId: ToolCallId(name + turn + path), signal: new AbortController().signal })
        if (result.isError) throw new Error(result.error.message)
      }
    }
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
    await expect.poll(() => ctx.workspaceChanges.checkpoints?.(session.id).length ?? 0, { timeout: 30_000 }).toBe(turn)
  }
  await page.getByRole('button', { name: 'IDE', exact: true }).click()
  await page.getByText('Workspace checkpoints', { exact: true }).click()
  await page.getByRole('button', { name: 'Refresh checkpoints' }).click()
  await page.getByRole('button', { name: 'Preview turn 2' }).click()
  await page.getByText('draft.txt', { exact: true }).last().waitFor()
  expect(await readFile(file, 'utf8')).toBe('second turn')
  await page.getByRole('button', { name: 'Cancel preview' }).click()
  expect(await readFile(file, 'utf8')).toBe('second turn')
  await page.getByRole('button', { name: 'Preview turn 1' }).click()
  await page.getByRole('button', { name: 'Confirm file restore' }).click()
  await page.getByText('File restore complete.', { exact: true }).waitFor()
  expect(await readFile(file, 'utf8')).toBe('start\r\nno final newline')
  expect(await readFile(separate, 'utf8')).toBe('\uFEFFbefore\r\n')
  await page.getByRole('button', { name: 'Preview turn 2' }).click()
  await page.getByText('first-only.txt', { exact: true }).last().waitFor()
  await page.getByRole('button', { name: 'Confirm file restore' }).click()
  await page.getByText('File restore complete.', { exact: true }).waitFor()
  expect(await readFile(file, 'utf8')).toBe('first turn\n')
  expect(await readFile(separate, 'utf8')).toBe('\uFEFFafter first turn')
  await page.getByRole('button', { name: 'Preview turn 1' }).click()
  await page.getByRole('button', { name: 'Confirm file restore' }).waitFor()
  await setSandboxMode(session, 'read-only')
  await page.getByRole('button', { name: 'Confirm file restore' }).click()
  await page.getByText('Permission denied', { exact: true }).waitFor()
  expect(await readFile(file, 'utf8')).toBe('first turn\n')
  expect(await readFile(separate, 'utf8')).toBe('\uFEFFafter first turn')
  await setSandboxMode(session, 'workspace-write')
  await page.getByRole('button', { name: 'Preview turn 1' }).click()
  await page.getByRole('button', { name: 'Confirm file restore' }).waitFor()
  await writeFile(file, 'outside edit')
  await page.getByRole('button', { name: 'Confirm file restore' }).click()
  await page.getByText('Restore stopped. Check each file’s result.', { exact: true }).waitFor()
  await page.getByText('Changed externally', { exact: true }).waitFor()
  expect(await readFile(file, 'utf8')).toBe('outside edit')
  expect(await readFile(separate, 'utf8')).toBe('\uFEFFafter first turn')
}, 180_000)
