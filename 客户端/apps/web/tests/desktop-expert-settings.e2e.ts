/** Open the shipped Desktop expert row in Chromium and persist its settings through the Host. */
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { chromium } from 'playwright'
import { expect, it, onTestFinished, vi } from 'vitest'
import yaml from 'js-yaml'
import { launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspaceZh, openSettings, ZH_BROWSER_LOCALE } from './support.ts'

const bundle = 'bailan-expert-orchestrator'
const rowId = 'dsh-expert-orchestrator'

async function setupExpertWeb(withTeam = false) {
  const root = await mkdtemp(join(tmpdir(), 'expert-settings-web-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, '.claude'))
  if (withTeam) vi.stubEnv('DSH_EXPERT_ORCHESTRATOR_PYTHON', process.env.DSH_EXPERT_ORCHESTRATOR_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'))
  vi.stubEnv('DSH_EXPERT_ORCHESTRATOR_SCHEMASTERY', undefined)
  vi.stubEnv('DSH_EXPERT_ORCHESTRATOR_TARGET_DIR', undefined)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const dir = join(root, bundle)
  await cp(fileURLToPath(new URL('../../desktop/bundled-plugins/bailan-expert-orchestrator', import.meta.url)), dir, { recursive: true })
  const modules = join(root, 'node_modules')
  const require = createRequire(new URL('../../cli/package.json', import.meta.url))
  await mkdir(join(modules, '@deepseek-ai'), { recursive: true })
  const link = process.platform === 'win32' ? 'junction' : 'dir'
  for (const [name, source] of [
    ['dsh-tools', '../../../packages/core/tools/'],
    ['dsh-typert-protocol', '../../../packages/typert/protocol/'],
    ['schemastery', '../../../vendor/schemastery/'],
  ] as const) {
    await symlink(fileURLToPath(new URL(source, import.meta.url)), join(modules, '@deepseek-ai', name), link)
  }
  await symlink(dirname(require.resolve('js-yaml/package.json')), join(modules, 'js-yaml'), link)
  const offline = join(root, 'offline.json')
  await writeFile(offline, JSON.stringify([
    { id: 'llm-relay', disabled: true },
    { id: 'relay-account', config: { apiOrigin: '' } },
    { id: 'media-controller', config: { relayURL: 'http://127.0.0.1:1' } },
  ]))
  const host = await launchWebScaffold({ profile: { packages: [{ dir, enabled: true }] }, extraOverlayPath: [
    fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)), offline,
    ...(withTeam ? [fileURLToPath(new URL('./agent-team-panel.overlay.yml', import.meta.url))] : []),
  ], extraInstallAnchors: withTeam ? [fileURLToPath(new URL('../../../packages/experimental/agent-team-profile/package.json', import.meta.url))] : [] })
  onTestFinished(() => host.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  return { host, browser }
}

it.skipIf(webSnapshotMode() === 'record')('opens the expert deployment row, validates and saves both live settings, and reads them after a reload', async () => {
  const { host, browser } = await setupExpertWeb()
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 1000 } })
  const consoleState = watchConsole(page)
  const renderErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes("slot entry crashed in 'plugins.row.config'")) renderErrors.push(message.text().split('\n')[0]!)
  })
  const panel = page.locator('[data-plugin-panel]')
  const open = async () => {
    await page.getByRole('navigation', { name: '全局面板' }).getByRole('button', { name: '插件', exact: true }).click()
    await panel.locator('[data-plugin-package="' + bundle + '"]').getByRole('button', { name: /^查看 /u }).click()
    const row = panel.locator('[data-plugin-row]').filter({ has: page.getByText(rowId, { exact: true }) })
    await row.getByRole('button', { name: /^配置 /u }).click({ timeout: 6_000 })
  }
  await page.goto(host.authenticatedUrl)
  await open()
  const claim = panel.getByRole('switch', { name: '提示级自动认领' })
  const size = panel.getByRole('textbox', { name: '回执大小上限（字节）' })
  const save = panel.getByRole('button', { name: '保存', exact: true })
  await expect.poll(async () => ({ visible: await claim.isVisible(), renderErrors }), { timeout: 10_000 })
    .toEqual({ visible: true, renderErrors: [] })
  expect(await panel.locator('[data-plugin-config]').ariaSnapshot()).toMatchInlineSnapshot(`
    "- switch "提示级自动认领" [checked]
    - text: 提示级自动认领
    - paragraph: 只读派工或明确交给项目经理的纯规划任务遇到任务编号时尝试认领。带任务编号的实施派工始终要求先认领成功。
    - text: 回执大小上限（字节）
    - textbox "回执大小上限（字节）":
      - /placeholder: ""
      - text: "32768"
    - paragraph: 按 UTF-8 字节计算。超限时保存完整回执并返回读取方式。
    - button "保存" [disabled]"
  `)
  await claim.click()
  await size.fill('4095')
  expect(await size.getAttribute('aria-invalid')).toBe('true')
  expect(await save.isDisabled()).toBe(true)
  await size.fill('4096')
  await save.click()
  const document = join(host.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml')
  const readRows = async () => yaml.load(await readFile(document, 'utf8'))
  await expect.poll(readRows).toContainEqual(expect.objectContaining({
    id: rowId, config: { autoClaim: false, expertTools: { maxResultBytes: 4096 } },
  }))
  await page.reload()
  await open()
  expect(await claim.getAttribute('aria-checked')).toBe('false')
  expect(await size.inputValue()).toBe('4096')
  expect(await save.isDisabled()).toBe(true)
  const reset = panel.getByRole('button', { name: '恢复默认', exact: true })
  expect(await reset.count()).toBe(2)
  await reset.first().click()
  await reset.click()
  expect(await claim.getAttribute('aria-checked')).toBe('true')
  expect(await size.inputValue()).toBe('32768')
  await save.click()
  await expect.poll(() => save.isDisabled()).toBe(true)
  await page.reload()
  await open()
  expect(await claim.getAttribute('aria-checked')).toBe('true')
  expect(await size.inputValue()).toBe('32768')
  expect(await reset.count()).toBe(0)
  expect(renderErrors).toEqual([])
  expect(consoleState.pageErrors).toEqual([])
})

it.skipIf(webSnapshotMode() === 'record')('previews, cancels and imports project Markdown through the expert settings', async () => {
  const { host, browser } = await setupExpertWeb()
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1150, height: 900 } })
  await page.goto(host.authenticatedUrl)
  await connectFreshWorkspaceZh(page, host.workspaceCwd, 'markdown-project', false)
  await openSettings(page, 'zh')
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  await dialog.getByRole('button', { name: '白岚专家提供 · 专家来源' }).click()
  const panel = dialog.getByRole('region', { name: '导入项目专家或技能' })
  const fileInput = panel.getByLabel('Markdown 文件')
  async function selectFile(name: string, fields: string[]) {
    const lines = ['---', 'name: ' + name, 'description: Review local notes', 'version: 2', ...fields, '---', 'Check the document headings.']
    await fileInput.setInputFiles({ name: 'review.md', mimeType: 'text/markdown', buffer: Buffer.from(lines.join('\n')) })
    await panel.getByRole('button', { name: '预览导入' }).click()
  }
  const dest = join(host.workspaceCwd, 'markdown-project', '.dsh', 'experts', 'notes-review.md')
  await selectFile('notes-review', ['requiresSkills: [absent-import-fixture]'])
  await panel.getByText('缺少技能：absent-import-fixture').waitFor()
  const confirm = panel.getByRole('button', { name: '确认写入项目' })
  expect(await confirm.isDisabled()).toBe(true)
  await panel.getByRole('button', { name: '取消预览' }).click()
  await expect(readFile(dest)).rejects.toMatchObject({ code: 'ENOENT' })
  await selectFile('notes-review', [])
  await panel.getByRole('heading', { name: 'notes-review' }).waitFor()
  expect(await panel.getByText('review.md', { exact: true }).count()).toBe(1)
  expect(await panel.getByText('2', { exact: true }).count()).toBe(1)
  await confirm.click()
  await panel.getByRole('status').getByText('已写入 .dsh/experts/notes-review.md').waitFor()
  const saved = await readFile(dest, 'utf8')
  expect(saved).toContain('import-source: "review.md"')
  expect(saved).toContain('Check the document headings.')
  await selectFile('notes-review', [])
  await panel.getByText('项目已有同名定义，请更改名称后重新预览。').waitFor()
  expect(await confirm.isDisabled()).toBe(true)
  await panel.getByLabel('定义类型').selectOption('skill')
  await selectFile('notes-skill', [])
  await panel.getByRole('heading', { name: 'notes-skill' }).waitFor()
  await confirm.click()
  await panel.getByRole('status').getByText('已写入 .dsh/skills/notes-skill/SKILL.md').waitFor()
  expect(await readFile(join(host.workspaceCwd, 'markdown-project', '.dsh', 'skills', 'notes-skill', 'SKILL.md'), 'utf8')).toContain('name: notes-skill')
  await panel.getByLabel('定义类型').selectOption('expert')
  await selectFile('review-with-notes', ['requiresSkills: [notes-skill]'])
  await expect.poll(() => confirm.isEnabled()).toBe(true)
  expect(await panel.getByText('缺少技能：notes-skill').count()).toBe(0)
})

it.skipIf(webSnapshotMode() === 'record')('selects each project board explicitly in the Agent Team panel and refreshes its read-only snapshot', async () => {
  const { host, browser } = await setupExpertWeb(true)
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
  page.setDefaultTimeout(12_000)
  await page.goto(host.authenticatedUrl)
  const project = 'team-boards'
  await connectFreshWorkspaceZh(page, host.workspaceCwd, project, false)
  const agent = host.ctx.agents.list().find(item => item.session.header.cwd === join(host.workspaceCwd, project))
  if (!agent) throw new Error('The team workspace has no session')
  const session = agent.session
  session.append('turn/start', { turn: 1 })
  session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Show the project boards.' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createMessage({ role: 'assistant', content: [{ type: 'text', text: 'Choose the project board.' }], source: { kind: 'model', provider: 'fixture', model: 'fixture' } }) }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  await host.ctx.sessions.flush(session)
  await page.getByText('Choose the project board.', { exact: true }).waitFor({ timeout: 12_000 })
  await page.locator('[data-team-action]').getByRole('button', { name: /智能体团队/u }).click()
  const viewer = page.getByRole('region', { name: '专家项目板' })
  await viewer.getByText('此工作区没有项目板。').waitFor()
  const dir = join(host.workspaceCwd, project, '.expert-taskboards')
  await mkdir(dir)
  const board = (title: string, revision: number) => JSON.stringify({ seq: 1, revision, tasks: { T1: { id: 'T1', title, status: 'ready', owner: '', dep: [] } } })
  const first = board('Review the layout', 3)
  const second = board('Check translations', 7)
  await writeFile(join(dir, 'alpha.json'), first)
  await writeFile(join(dir, 'beta.json'), second)
  const refresh = viewer.getByRole('button', { name: '刷新项目板' })
  await refresh.click()
  const picker = viewer.getByRole('combobox', { name: '选择项目板' })
  await picker.waitFor()
  expect(await picker.inputValue()).toBe('')
  expect(await viewer.getByRole('listitem').count()).toBe(0)
  await picker.selectOption('.expert-taskboards/alpha.json')
  await viewer.getByText('Review the layout', { exact: true }).waitFor()
  expect(await viewer.getByRole('listitem').innerText()).toContain('T1')
  await picker.selectOption('.expert-taskboards/beta.json')
  await viewer.getByText('Check translations', { exact: true }).waitFor()
  expect(await viewer.getByRole('listitem').innerText()).toContain('T1')
  expect(await viewer.getByText('Review the layout').count()).toBe(0)
  expect(await readFile(join(dir, 'alpha.json'), 'utf8')).toBe(first)
  expect(await readFile(join(dir, 'beta.json'), 'utf8')).toBe(second)
  await writeFile(join(dir, 'beta.json'), 'invalid')
  await refresh.click()
  await viewer.getByRole('alert').waitFor()
  expect(await viewer.getByRole('listitem').count()).toBe(0)
  expect(await readFile(join(dir, 'beta.json'), 'utf8')).toBe('invalid')
  await writeFile(join(dir, 'beta.json'), board('Review the revised translation', 8))
  await refresh.click()
  await viewer.getByText('Review the revised translation', { exact: true }).waitFor()
  expect(await viewer.getByText('版本 8 · 显示 1/1 项任务').count()).toBe(1)
  expect((await readdir(dir)).sort()).toEqual(['alpha.json', 'beta.json'])
})
