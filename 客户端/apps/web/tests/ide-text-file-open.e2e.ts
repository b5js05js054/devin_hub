/** Open, edit and close real workspace files through the browser IDE and Host. */
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { afterAll, aroundEach, beforeAll, expect, it, onTestFailed } from 'vitest'
import { launchWebScaffold, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot, writeComposerDraft } from './support.ts'

let scaffold: WebScaffold
let browser: Browser
let page: Page
let workspace: string

beforeAll(async () => { browser = await chromium.launch() })

afterAll(async () => { await browser?.close() })

aroundEach(async (runTest) => {
  scaffold = await launchWebScaffold()
  try {
    workspace = join(scaffold.workspaceCwd, 'workspace')
    page = await newEnglishPage(browser)
    try {
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await connectFreshWorkspace(page, scaffold.workspaceCwd)
      await runTest()
    } finally { await page.close() }
  } finally { await scaffold.close() }
}, 120_000)

it('opens UTF-8 JSON under a Chinese directory from the file tree', async () => {
  onTestFailed(() => saveFailureShot(page, 'web-e2e-ide-text-file-open'))
  const directory = join(workspace, '客户端')
  await mkdir(directory, { recursive: true })
  const packageJson = await readFile(new URL('../../../package.json', import.meta.url))
  await writeFile(join(directory, 'package.json'), packageJson)
  await page.getByRole('button', { name: 'IDE', exact: true }).click()
  const ide = page.locator('[data-ide]')
  const tree = ide.getByRole('tree', { name: 'Files', exact: true })
  await tree.getByRole('treeitem', { name: '客户端', exact: true }).click()
  await tree.getByRole('treeitem', { name: 'package.json', exact: true }).click()
  const editor = ide.locator('[data-ide-column="editor"]')
  await expect.poll(() => editor.innerText(), { timeout: 30_000 }).toContain('@deepseek-ai/dsh-root')
  expect(await editor.getByRole('alert').count()).toBe(0)
}, 30_000)

async function openFile(name: string, contents: string): Promise<Locator> {
  await writeFile(join(workspace, name), contents)
  await page.getByRole('button', { name: 'IDE', exact: true }).click()
  await page.getByRole('tree', { name: 'Files', exact: true }).getByRole('treeitem', { name, exact: true }).click()
  // Inline review also renders read-only original lines with the same text.
  return page.locator('[data-code-editor] .monaco-editor:not(.original-in-monaco-diff-editor):visible')
}

it('appends the unsaved selection and its exact range to the existing Agent draft without starting a turn', async () => {
  const onDisk = 'saved on disk\n'
  const editor = await openFile('selection.txt', onDisk)
  const ide = page.locator('[data-ide]')
  const input = ide.locator('[data-composer-input]:visible')
  await writeComposerDraft(page, input, 'First Agent draft')
  const agents = ide.getByRole('tablist', { name: 'Agent conversations' })
  await agents.getByRole('button', { name: 'New Agent conversation' }).click()
  await expect.poll(() => agents.getByRole('tab').nth(1).getAttribute('aria-selected')).toBe('true')
  await writeComposerDraft(page, input, 'Review this excerpt')
  const turns: number[] = []
  const off = scaffold.ctx.on('session/event', (_session, event) => {
    if (event.type === 'turn/start') turns.push(event.data.turn)
  })
  try {
    await editor.locator('.view-line:visible').filter({ hasText: 'saved on disk' }).click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('outside the selection\nunsaved selection')
    await page.keyboard.press('Shift+Home')
    await ide.getByRole('button', { name: 'Reference selection in Agent draft' }).click()
    await ide.getByText('Appended to the Agent draft; not sent.', { exact: true }).waitFor()
    const draftText = await input.innerText()
    expect(draftText).toContain('Review this excerpt')
    expect(draftText).toContain('selection.txt:2:1-2:18')
    expect(draftText).toContain('unsaved selection')
    expect(draftText).not.toContain('outside the selection')
    await agents.getByRole('tab').first().click()
    expect(await input.innerText()).toBe('First Agent draft')
    expect(await readFile(join(workspace, 'selection.txt'), 'utf8')).toBe(onDisk)
    expect(turns).toHaveLength(0)
  } finally { off() }
}, 30_000)

it('restores focus after opening a temporary file column on a narrow screen', async () => {
  await openFile('layout.txt', 'layout test\n')
  const ide = page.locator('[data-ide]')
  const files = ide.locator('[data-ide-column="files"]')
  const agent = ide.locator('[data-ide-column="agent"]')
  const center = ide.locator('[data-ide-column="editor"]')
  const focus = center.getByRole('button', { name: 'Focus editor' })
  expect(await files.isVisible()).toBe(true)
  await focus.click()
  await files.waitFor({ state: 'hidden' })
  await agent.waitFor({ state: 'hidden' })
  await focus.click()
  await files.waitFor()
  await agent.waitFor()
  await page.setViewportSize({ width: 900, height: 800 })
  await files.waitFor({ state: 'hidden' })
  const toggle = center.getByRole('button', { name: 'Expand file column' })
  await toggle.click()
  await files.waitFor()
  await files.getByRole('treeitem', { name: 'layout.txt' }).focus()
  await page.keyboard.press('Escape')
  await files.waitFor({ state: 'hidden' })
  expect(await toggle.evaluate(button => button === document.activeElement)).toBe(true)
  await page.setViewportSize({ width: 1680, height: 1000 })
  await files.waitFor()
  await agent.waitFor()
}, 45_000)

it('reads staged and unstaged patches and reports a missing language provider', async () => {
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: workspace, encoding: 'utf8' })
  git('init', '-q', '-b', 'ide-test')
  const name = 'example.no-language-provider'
  await writeFile(join(workspace, name), 'staged content\n')
  git('add', '--', name)
  const editor = await openFile(name, 'unstaged content\n')
  await editor.locator('.view-line:visible').filter({ hasText: 'unstaged content' }).waitFor()
  const before = git('--no-optional-locks', 'status', '--porcelain=v1')
  const tools = page.getByRole('tabpanel', { name: 'Git', exact: true })
  await tools.getByRole('button', { name: 'Refresh Git status' }).click()
  await expect.poll(() => tools.innerText(), { timeout: 30_000 }).toContain('ide-test')
  await tools.getByRole('region', { name: 'Staged (1)', exact: true }).getByRole('button', { name: 'View diff for ' + name }).click()
  await expect.poll(() => tools.innerText(), { timeout: 30_000 }).toContain('+staged content')
  await tools.getByRole('region', { name: 'Unstaged (1)', exact: true }).getByRole('button', { name: 'View diff for ' + name }).click()
  await expect.poll(() => tools.innerText(), { timeout: 30_000 }).toContain('+unstaged content')
  expect(git('--no-optional-locks', 'status', '--porcelain=v1')).toBe(before)
  await page.getByRole('tab', { name: 'Language tools' }).click()
  const language = page.getByRole('tabpanel', { name: 'Language tools' })
  await language.getByRole('button', { name: 'Check diagnostics' }).click()
  await expect.poll(() => language.innerText(), { timeout: 30_000 }).toContain('No language service is available for this file.')
  expect(await readFile(join(workspace, name), 'utf8')).toBe('unstaged content\n')
}, 60_000)

it('folds and unfolds a function without hiding the following statement', async () => {
  const editor = await openFile('fold.ts', 'function answer() {\n  return 42\n}\nconst outside = answer()\n')
  const body = editor.locator('.view-line:visible').filter({ hasText: /return\s+42/ })
  const outside = editor.locator('.view-line:visible').filter({ hasText: 'outside' })
  await body.waitFor()
  await editor.getByTitle('Click to collapse the range.').click({ timeout: 10_000 })
  await body.waitFor({ state: 'hidden' })
  await outside.waitFor()
  await editor.getByTitle('Click to expand the range.').click()
  await body.waitFor()
}, 30_000)

it('preserves undo when visiting another file for the first time', async () => {
  await writeFile(join(workspace, 'next.ts'), 'const next = 2\n')
  const original = 'const original = 1\n'
  const editor = await openFile('first.ts', original)

  await editor.locator('.view-line').filter({ hasText: 'original' }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('x')
  await editor.locator('.view-line').filter({ hasText: /^x$/u }).waitFor()
  const tree = page.getByRole('tree', { name: 'Files', exact: true })
  await tree.getByRole('treeitem', { name: 'next.ts', exact: true }).click()
  await editor.locator('.view-line').filter({ hasText: 'next' }).waitFor()
  await page.getByRole('tab').filter({ hasText: 'first.ts' }).click()
  await editor.locator('.view-line').filter({ hasText: /^x$/u }).click()
  await page.keyboard.press('ControlOrMeta+z')
  await editor.locator('.view-line').filter({ hasText: 'original' }).waitFor({ timeout: 5_000 })
  expect(await readFile(join(workspace, 'first.ts'), 'utf8')).toBe(original)
}, 30_000)

it('reviews external edits inline, then returns to the foldable editor with the accepted text', async () => {
  const contents = 'function answer() {\n  return 1\n}\n'
  const editor = await openFile('review.ts', contents)
  const file = join(workspace, 'review.ts')
  const fold = editor.getByTitle('Click to collapse the range.')
  await fold.waitFor({ timeout: 10_000 })

  const accepted = contents.replace('return 1', 'return 2')
  await writeFile(file, accepted)
  const review = page.locator('[data-ide-review]')
  await review.waitFor({ timeout: 5_000 })
  await expect.poll(() => page.locator('[data-code-editor] button').allTextContents(), { timeout: 5_000 }).toContain('Accept')
  await page.getByText('Accept', { exact: true }).click({ timeout: 5_000 })
  await review.waitFor({ state: 'hidden', timeout: 5_000 })
  await fold.waitFor({ timeout: 5_000 })
  expect(await readFile(file, 'utf8')).toBe(accepted)

  await writeFile(file, accepted.replace('return 2', 'return 3'))
  await review.waitFor({ timeout: 5_000 })
  await page.getByText('Reject', { exact: true }).click({ timeout: 5_000 })
  await review.waitFor({ state: 'hidden', timeout: 5_000 })
  await fold.waitFor({ timeout: 5_000 })
  expect(await readFile(file, 'utf8')).toBe(accepted)
}, 30_000)

it.each([
  ['.bashrc', 'echo ready\n'],
  ['run-task', '#!/usr/bin/env bash\necho ready\n'],
])('toggles a shell line comment in %s', async (name, contents) => {
  const editor = await openFile(name, contents)
  const command = editor.locator('.view-line:visible').filter({ hasText: /echo\s+ready/ })
  await command.click()
  await page.keyboard.press('ControlOrMeta+/')
  await expect.poll(() => command.innerText(), { timeout: 5_000 }).toMatch(/^\s*#\s*echo\s+ready\s*$/u)
  await page.keyboard.press('ControlOrMeta+/')
  await expect.poll(() => command.innerText()).toMatch(/^\s*echo\s+ready\s*$/u)
}, 30_000)

const original = 'const original = true\n'
const draft = "const title = '客户端'\nconst length = title.length\nconsole.log(length)\n"

async function editAndRequestClose() {
  const editor = await openFile('draft.ts', original)
  await editor.locator('.view-line:visible').filter({ hasText: 'original' }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(draft)
  const lastLine = editor.locator('.view-line:visible').filter({ hasText: 'console.log(length)' })
  await lastLine.waitFor()
  const tab = page.locator('[data-ide-tab]').filter({ hasText: 'draft.ts' })
  const close = tab.getByRole('button', { name: 'Close draft.ts', exact: true })
  await close.click()
  const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'))
  await dialog.waitFor()
  const path = join(workspace, 'draft.ts')
  expect(await readFile(path, 'utf8')).toBe(original)
  return { tab, close, dialog, lastLine, path }
}

it('saves the multiline draft to disk and removes the tab from the close dialog', async () => {
  const { tab, dialog, path } = await editAndRequestClose()
  await expect.poll(() => dialog.getByRole('button').allTextContents()).toContain('Save and close')
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await tab.waitFor({ state: 'detached' })
  expect(await readFile(path, 'utf8')).toBe(draft)
}, 30_000)

it('keeps the draft on cancel and leaves the disk unchanged on discard', async () => {
  const { tab, close, dialog, lastLine, path } = await editAndRequestClose()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await tab.waitFor()
  await lastLine.waitFor()
  expect(await readFile(path, 'utf8')).toBe(original)
  await close.click()
  await dialog.getByRole('button', { name: /^Discard\b/i }).click()
  await dialog.waitFor({ state: 'hidden' })
  await tab.waitFor({ state: 'detached' })
  expect(await readFile(path, 'utf8')).toBe(original)
}, 30_000)
