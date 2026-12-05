/** Review a real TypeScript rename through the shipped IDE and save the resulting drafts. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold } from '../scaffold.ts'
import { connectFreshWorkspace, newEnglishPage } from '../support.ts'

const languagePackages = new URL('../../../../packages/lsp/', import.meta.url)
const resolve = createRequire(new URL('lsp-stdio/package.json', languagePackages)).resolve

it('previews an unsaved TypeScript rename and saves both confirmed files through the IDE', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'ide-language-config-'))
  onTestFinished(() => rm(configDir, { recursive: true, force: true }))
  const overlay = join(configDir, 'typescript.patch.yml')
  await writeFile(overlay, JSON.stringify([{ insert: [
    { id: 'language-registry', name: '@deepseek-ai/dsh-lsp' },
    { id: 'typescript-provider', name: '@deepseek-ai/dsh-lsp-stdio', config: { servers: { typescript: {
      command: process.execPath,
      args: [resolve('typescript-language-server/lib/cli.mjs'), '--stdio'],
      extensionToLanguage: { '.ts': 'typescript' },
      initializationOptions: { tsserver: { path: resolve('typescript/lib/tsserver.js'), useSyntaxServer: 'never' } },
    } } } },
  ] }]))
  const host = await launchWebScaffold({
    profile: { packages: ['lsp/', 'lsp-stdio/'].map(name => ({ dir: fileURLToPath(new URL(name, languagePackages)) })) },
    extraOverlayPath: [fileURLToPath(new URL('../pin-browse-picker.overlay.yml', import.meta.url)), overlay],
  })
  onTestFinished(() => host.close())
  const executablePath = process.env['DSH_LANGUAGE_EDIT_BROWSER']
  const browser = await chromium.launch(executablePath ? { executablePath } : {})
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  await page.goto(host.authenticatedUrl)
  await connectFreshWorkspace(page, host.workspaceCwd)
  const cwd = join(host.workspaceCwd, 'workspace')
  const agent = host.ctx.agents.list().find(item => item.session.header.cwd === cwd && !item.session.header.parentSession)
  if (!agent) throw new Error('The selected workspace has no Session')
  await setSandboxMode(agent.session, 'workspace-write')
  const source = join(cwd, 'a.ts'), dependent = join(cwd, 'b.ts')
  const original = 'export const n = 3\r\n'
  const reference = "import { n } from './a'\r\nexport const plus = n + 1\r\n"
  await writeFile(source, original)
  await writeFile(dependent, reference)
  await writeFile(join(cwd, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }))
  await page.getByRole('button', { name: 'IDE', exact: true }).click()
  await page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'a.ts', exact: true }).click()
  const editor = page.locator('[data-code-editor] .monaco-editor:not(.original-in-monaco-diff-editor):visible')
  await editor.locator('.view-line:visible').filter({ hasText: 'export const' }).click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.insertText('/*😀*/ ')
  await page.keyboard.press('End')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText('7')
  for (const _ of 'n = 7') await page.keyboard.press('ArrowLeft')
  await page.getByRole('tab', { name: 'Language tools' }).click()
  const panel = page.getByRole('tabpanel', { name: 'Language tools' })
  await panel.getByLabel('New symbol name').fill('total')
  await panel.getByRole('button', { name: 'Preview rename' }).click()
  const preview = panel.getByRole('region', { name: 'Preview changes' })
  await preview.or(panel.getByRole('alert')).first().waitFor()
  expect(await panel.getByRole('alert').allTextContents()).toEqual([])
  const displayedPaths = await preview.getByRole('heading', { level: 4 }).allTextContents()
  expect(displayedPaths.map(normalize).sort()).toEqual([source, dependent].sort())
  expect(await readFile(source, 'utf8')).toBe(original)
  expect(await readFile(dependent, 'utf8')).toBe(reference)
  await preview.getByRole('button', { name: 'Apply to drafts' }).click()
  await panel.getByText('Changes applied to editor drafts. Save the files to write them to disk.').waitFor()
  expect(await readFile(source, 'utf8')).toBe(original)
  expect(await readFile(dependent, 'utf8')).toBe(reference)
  for (const name of ['a.ts', 'b.ts']) {
    const tab = page.locator('[data-ide-tab]').filter({ hasText: name })
    await tab.getByRole('button', { name: 'Close ' + name, exact: true }).click()
    const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'))
    await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
    await tab.waitFor({ state: 'detached' })
  }
  expect(await readFile(source, 'utf8')).toBe('/*😀*/ export const total = 7\r\n')
  expect(await readFile(dependent, 'utf8')).toBe(reference.replaceAll(/\bn\b/gu, 'total'))
}, 180_000)
