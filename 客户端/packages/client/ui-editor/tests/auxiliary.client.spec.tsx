// @vitest-environment jsdom
/** Git and saved-file language tools through the production Slot renderer and disposable registration. */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { RemoteError, SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { IdeGitDiff, IdeGitStatus, IdeLanguageDiagnostics, IdeLanguageLocations } from '../src/host/types.ts'
import type { IdeAuxiliaryOwner } from '../src/client/ide-types.ts'
import { installIdeAuxiliary } from '../src/client/auxiliary/index.ts'

const SESSION = 'auxiliary-one' as SessionId
const SLOT = 'ide.workspace.auxiliary'
const plugin = { inject: ['slots', 'locale', 'remote.ideGit', 'remote.ideLanguage'], apply: installIdeAuxiliary }
const STATUS: IdeGitStatus = {
  branch: 'feature/editor', detached: false, truncated: false,
  entries: [
    { path: 'src/both.ts', indexStatus: 'M', worktreeStatus: 'M', untracked: false },
    { path: 'new <file>.ts', indexStatus: '?', worktreeStatus: '?', untracked: true },
  ],
}

async function bench(declare = true) {
  const rt = await SlotTestRuntime.create()
  onTestFinished(() => rt.dispose())
  const locale = new LocaleRuntime(rt.ctx)
  locale.setLocale('zh')
  rt.ctx.provide('locale', locale)
  rt.slots.installLocale(locale)
  await rt.sessions.add({ id: SESSION, summary: { cwd: 'C:/repo' } })
  const session = rt.sessions.retainFor(rt.ctx, SESSION)
  const status = vi.fn(async (_scope: SessionId, _signal: AbortSignal): Promise<RemoteResult<IdeGitStatus>> => ({ ok: true, value: STATUS }))
  const diff = vi.fn(async (_scope: SessionId, path: string, staged: boolean, _signal: AbortSignal): Promise<RemoteResult<IdeGitDiff>> => ({
    ok: true as const, value: { path, staged, kind: 'text', patch: '--- a/src/both.ts\n+++ b/src/both.ts\n@@ -1 +1 @@\n-old\n+<img src=x onerror=alert(1)>\n' } satisfies IdeGitDiff,
  }))
  const definition = vi.fn(async (_scope: SessionId, _path: string, _position: { line: number; character: number }, _signal: AbortSignal): Promise<RemoteResult<IdeLanguageLocations>> => ({
    ok: true as const, value: { locations: [], truncated: false } satisfies IdeLanguageLocations,
  }))
  const references = vi.fn(async (_scope: SessionId, _path: string, _position: { line: number; character: number }, _signal: AbortSignal): Promise<RemoteResult<IdeLanguageLocations>> => ({
    ok: true, value: { locations: [], truncated: false },
  }))
  const diagnostics = vi.fn(async (_scope: SessionId, _path: string, _signal: AbortSignal): Promise<RemoteResult<IdeLanguageDiagnostics>> => ({
    ok: true as const, value: { diagnostics: [], truncated: false } satisfies IdeLanguageDiagnostics,
  }))
  rt.remote.provideNamespaces({ ideGit: { status, diff }, ideLanguage: { definition, references, diagnostics } })
  const declareSlot = () => rt.declare({ [SLOT]: { kind: 'list', scope: 'session' } })
  if (declare) await declareSlot()
  const feature = await rt.mount(plugin)
  const openLocation = vi.fn<IdeAuxiliaryOwner['openLocation']>()
  const owner: IdeAuxiliaryOwner = { path: 'C:/repo/a.ts', cursor: { line: 3, column: 9 }, dirty: false, openLocation }
  return { rt, locale, session, feature, declareSlot, owner, openLocation, status, diff, definition, references, diagnostics,
    render: (next = owner) => rt.renderSlot(SLOT, next, { session }) }
}

describe('IDE auxiliary Slot', () => {
  it('shows real Git groups after refresh and opens a changed file without inventing an untracked patch', async () => {
    const b = await bench()
    b.render()
    expect(b.status).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    const staged = await screen.findByRole('region', { name: '已暂存（1）' })
    const unstaged = screen.getByRole('region', { name: '未暂存（1）' })
    const untracked = screen.getByRole('region', { name: '未跟踪（1）' })
    expect(screen.getByText('feature/editor')).not.toBeNull()
    expect(within(staged).getByRole('button', { name: '打开 src/both.ts' })).not.toBeNull()
    expect(within(unstaged).getByRole('button', { name: '打开 src/both.ts' })).not.toBeNull()
    fireEvent.click(within(untracked).getByRole('button', { name: '打开 new <file>.ts' }))
    expect(b.openLocation).toHaveBeenCalledExactlyOnceWith({ path: 'new <file>.ts', line: 1, column: 1 })
    expect(within(untracked).queryByRole('button', { name: /差异/ })).toBeNull()
    expect(b.diff).not.toHaveBeenCalled()
    expect(b.status).toHaveBeenCalledExactlyOnceWith(SESSION, expect.any(AbortSignal))
  })

  it('loads each real staged/working diff as inert text and reports binary and empty patches honestly', async () => {
    const b = await bench()
    const { container } = b.render()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    const staged = await screen.findByRole('region', { name: '已暂存（1）' })
    fireEvent.click(within(staged).getByRole('button', { name: '查看 src/both.ts 的差异' }))
    const patch = await screen.findByRole('region', { name: '已暂存差异：src/both.ts' })
    expect(patch.querySelector('pre')?.textContent).toContain('+<img src=x onerror=alert(1)>')
    expect(container.querySelector('img')).toBeNull()
    expect(b.diff).toHaveBeenLastCalledWith(SESSION, 'src/both.ts', true, expect.any(AbortSignal))
    b.diff.mockResolvedValueOnce({ ok: true, value: { path: 'src/both.ts', staged: false, kind: 'binary', patch: '' } })
    fireEvent.click(within(screen.getByRole('region', { name: '未暂存（1）' })).getByRole('button', { name: '查看 src/both.ts 的差异' }))
    expect(await screen.findByText('二进制文件，无法预览文本差异')).not.toBeNull()
    expect(b.diff).toHaveBeenLastCalledWith(SESSION, 'src/both.ts', false, expect.any(AbortSignal))
    b.diff.mockResolvedValueOnce({ ok: true, value: { path: 'src/both.ts', staged: false, kind: 'text', patch: '' } })
    fireEvent.click(within(screen.getByRole('region', { name: '未暂存（1）' })).getByRole('button', { name: '查看 src/both.ts 的差异' }))
    expect(await screen.findByText('没有可显示的文本差异')).not.toBeNull()
  })

  it.each([
    ['ide-git/not-repository', '当前工作区不是 Git 仓库'],
    ['ide-git/unavailable', '主机未提供可用的 Git'],
    ['ide-git/session-unavailable', '会话尚未就绪，请稍后刷新'],
    ['ide-host/denied', '没有权限读取当前工作区'],
    ['ide-host/timeout', '查询超时，请重试'],
    ['ide-host/too-large', '结果超过主机读取上限'],
  ])('keeps %s distinct from a successful empty Git status', async (code, text) => {
    const b = await bench()
    b.status.mockRejectedValueOnce({ code, message: '<script>not trusted</script>' })
    b.render()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', text)
    expect(screen.queryByText('工作区没有 Git 改动')).toBeNull()
    expect(screen.queryByText('<script>not trusted</script>')).toBeNull()
    b.status.mockResolvedValueOnce({ ok: true, value: { branch: null, detached: true, entries: [], truncated: true } })
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    expect(await screen.findByText('分离的 HEAD')).not.toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('仅显示部分工作区文件，刷新不会扩大查询范围')).not.toBeNull()
  })

  it('aborts and ignores a late diff when the active file changes', async () => {
    const b = await bench()
    let resolveDiff: ((result: RemoteResult<IdeGitDiff>) => void) | undefined
    b.diff.mockReturnValueOnce(new Promise(resolve => { resolveDiff = resolve }))
    const view = b.render()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    fireEvent.click(within(await screen.findByRole('region', { name: '已暂存（1）' })).getByRole('button', { name: '查看 src/both.ts 的差异' }))
    const signal = b.diff.mock.calls[0]?.[3]
    expect(signal?.aborted).toBe(false)
    view.update({ ...b.owner, path: 'C:/repo/next.ts' })
    expect(signal?.aborted).toBe(true)
    await act(async () => { resolveDiff?.({ ok: true, value: { path: 'src/both.ts', staged: true, kind: 'text', patch: 'stale patch' } }) })
    expect(screen.queryByText('stale patch')).toBeNull()
    expect(screen.getByText('刷新以查看磁盘上的 Git 状态')).not.toBeNull()
  })

  it('queries saved definitions and references explicitly in zero-based UTF16 and opens one-based ranges', async () => {
    const b = await bench()
    const range = { start: { line: 8, character: 2 }, end: { line: 8, character: 7 } }
    b.definition.mockResolvedValueOnce({ ok: true, value: { locations: [{ absolutePath: 'C:/repo/target.ts', range }], truncated: true } })
    b.render()
    fireEvent.click(screen.getByRole('tab', { name: '语言工具' }))
    expect(b.definition).not.toHaveBeenCalled()
    expect(screen.getByText('定义、引用和诊断查询使用磁盘上已保存的文件')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '转到定义' }))
    const result = await screen.findByRole('button', { name: '打开 C:/repo/target.ts:9:3' })
    expect(b.definition).toHaveBeenCalledExactlyOnceWith(SESSION, 'C:/repo/a.ts', { line: 2, character: 8 }, expect.any(AbortSignal))
    fireEvent.click(result)
    expect(b.openLocation).toHaveBeenLastCalledWith({ path: 'C:/repo/target.ts', line: 9, column: 3, endLine: 9, endColumn: 8 })
    expect(screen.getByText('部分结果已省略（超出工作区或主机上限）')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查找引用' }))
    expect(await screen.findByText('没有找到引用')).not.toBeNull()
    expect(b.references).toHaveBeenCalledExactlyOnceWith(SESSION, 'C:/repo/a.ts', { line: 2, character: 8 }, expect.any(AbortSignal))
  })

  it('renders saved diagnostics with their severity, source, code and range, not HTML', async () => {
    const b = await bench()
    b.diagnostics.mockResolvedValueOnce({ ok: true, value: { truncated: false, diagnostics: [{
      range: { start: { line: 1, character: 4 }, end: { line: 1, character: 6 } },
      severity: 'warning', source: 'ts', code: 'W42', message: '<svg onload=alert(1)>',
    }] } })
    const { container } = b.render()
    fireEvent.click(screen.getByRole('tab', { name: '语言工具' }))
    fireEvent.click(screen.getByRole('button', { name: '检查诊断' }))
    const row = await screen.findByRole('button', { name: '打开 C:/repo/a.ts:2:5' })
    expect(row.textContent).toContain('<svg onload=alert(1)>')
    expect(row.textContent).toContain('警告')
    expect(row.textContent).toContain('ts')
    expect(row.textContent).toContain('W42')
    expect(container.querySelector('svg')).toBeNull()
    expect(b.diagnostics).toHaveBeenCalledExactlyOnceWith(SESSION, 'C:/repo/a.ts', expect.any(AbortSignal))
    fireEvent.click(row)
    expect(b.openLocation).toHaveBeenLastCalledWith({ path: 'C:/repo/a.ts', line: 2, column: 5, endLine: 2, endColumn: 7 })
  })

  it('disables queries for a dirty or absent file and aborts a stale cursor request', async () => {
    const b = await bench()
    let resolveDefinition: ((value: RemoteResult<IdeLanguageLocations>) => void) | undefined
    b.definition.mockReturnValueOnce(new Promise(resolve => { resolveDefinition = resolve }))
    const view = b.render({ ...b.owner, dirty: true })
    fireEvent.click(screen.getByRole('tab', { name: '语言工具' }))
    expect(screen.getByText('请先保存文件，再查询定义、引用或诊断')).not.toBeNull()
    for (const name of ['转到定义', '查找引用', '检查诊断']) expect(screen.getByRole('button', { name })).toHaveProperty('disabled', true)
    view.update({ ...b.owner, path: undefined, cursor: undefined })
    expect(screen.getByText('先打开一个文件以使用语言工具')).not.toBeNull()
    expect(screen.getByRole('button', { name: '检查诊断' })).toHaveProperty('disabled', true)
    view.update({ ...b.owner, cursor: undefined })
    expect(screen.getByRole('button', { name: '转到定义' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '检查诊断' })).toHaveProperty('disabled', false)
    view.update(b.owner)
    fireEvent.click(screen.getByRole('button', { name: '转到定义' }))
    const signal = b.definition.mock.calls[0]?.[3]
    view.update({ ...b.owner, cursor: { line: 7, column: 2 } })
    expect(signal?.aborted).toBe(true)
    await act(async () => { resolveDefinition?.({ ok: true, value: { truncated: false, locations: [{ absolutePath: 'C:/repo/stale.ts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] } }) })
    expect(screen.queryByRole('button', { name: /stale/ })).toBeNull()
    expect(screen.queryByText('没有找到定义')).toBeNull()
  })

  it('reports no LSP provider as unavailable, not no diagnostics', async () => {
    const b = await bench()
    b.diagnostics.mockRejectedValueOnce({ code: 'ide-language/unavailable', details: { sourceCode: 'LSP_UNAVAILABLE' } })
    b.render()
    fireEvent.click(screen.getByRole('tab', { name: '语言工具' }))
    fireEvent.click(screen.getByRole('button', { name: '检查诊断' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '当前文件没有可用的语言服务')
    expect(screen.queryByText('没有诊断问题')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '检查诊断' }))
    expect(await screen.findByText('没有诊断问题')).not.toBeNull()
  })

  it('cancels superseded diffs and explicit queries, and refresh drops the previous patch', async () => {
    const b = await bench()
    let resolveOld: ((result: RemoteResult<IdeGitDiff>) => void) | undefined
    b.diff.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
    b.render()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    const staged = await screen.findByRole('region', { name: '已暂存（1）' })
    const unstaged = screen.getByRole('region', { name: '未暂存（1）' })
    fireEvent.click(within(staged).getByRole('button', { name: '查看 src/both.ts 的差异' }))
    const oldSignal = b.diff.mock.calls[0]?.[3]
    fireEvent.click(within(unstaged).getByRole('button', { name: '查看 src/both.ts 的差异' }))
    await screen.findByRole('region', { name: '未暂存差异：src/both.ts' })
    expect(oldSignal?.aborted).toBe(true)
    await act(async () => { resolveOld?.({ ok: true, value: { kind: 'text', path: 'src/both.ts', staged: true, patch: 'superseded' } }) })
    expect(screen.queryByText('superseded')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    expect(screen.queryByRole('region', { name: '未暂存差异：src/both.ts' })).toBeNull()
    await screen.findByRole('region', { name: '已暂存（1）' })
    let resolveStatus: ((result: RemoteResult<IdeGitStatus>) => void) | undefined
    b.status.mockReturnValueOnce(new Promise(resolve => { resolveStatus = resolve }))
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    expect(screen.getByRole('status').textContent).toBe('正在查询…')
    expect(screen.getByRole('button', { name: '刷新 Git 状态' })).toHaveProperty('disabled', true)
    const statusSignal = b.status.mock.calls.at(-1)?.[1]
    fireEvent.click(screen.getByRole('button', { name: '取消查询' }))
    expect(statusSignal?.aborted).toBe(true)
    await act(async () => { resolveStatus?.({ ok: true, value: STATUS }) })
    expect(screen.queryByText('feature/editor')).toBeNull()
  })

  it.each([
    ['remote-access/denied', '没有权限读取当前工作区'],
    ['ide-host/outside-workspace', '文件不在当前工作区内'],
    ['ide-host/not-found', '文件已不存在，请刷新文件列表'],
    ['ide-host/not-file', '请选择普通文件，不能查询目录或符号链接'],
    ['ide-git/failed', '查询失败，请重试'],
  ])('contains a %s diff error without replacing status with a successful empty patch', async (code, text) => {
    const b = await bench()
    b.diff.mockRejectedValueOnce({ code })
    b.render()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    fireEvent.click(within(await screen.findByRole('region', { name: '已暂存（1）' })).getByRole('button', { name: '查看 src/both.ts 的差异' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', text)
    expect(screen.getByText('feature/editor')).not.toBeNull()
    expect(screen.queryByText('没有可显示的文本差异')).toBeNull()
  })

  it('uses RemoteResult failures and does not revive a prior file result after switching back', async () => {
    const b = await bench()
    b.status.mockResolvedValueOnce({ ok: false, error: new RemoteError('ide-git/not-repository', 'raw Host error', {}) })
    const view = b.render()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '当前工作区不是 Git 仓库')
    b.status.mockResolvedValueOnce({ ok: true, value: { branch: null, detached: false, truncated: false, entries: [] } })
    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }))
    await screen.findByText('工作区没有 Git 改动')
    expect(screen.getByText('尚无提交')).not.toBeNull()
    view.update({ ...b.owner, path: 'C:/repo/b.ts' })
    view.update(b.owner)
    expect(screen.queryByText('工作区没有 Git 改动')).toBeNull()
    expect(screen.getByText('刷新以查看磁盘上的 Git 状态')).not.toBeNull()
  })

  it('cancels a pending language request when saved contents become dirty or its tab closes', async () => {
    const b = await bench()
    let rejectDefinition: ((error: unknown) => void) | undefined
    b.definition.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectDefinition = reject }))
    const view = b.render()
    fireEvent.click(screen.getByRole('tab', { name: '语言工具' }))
    fireEvent.click(screen.getByRole('button', { name: '转到定义' }))
    const signal = b.definition.mock.calls[0]?.[3]
    expect(screen.getByRole('button', { name: '查找引用' })).toHaveProperty('disabled', true)
    view.update({ ...b.owner, dirty: true })
    expect(signal?.aborted).toBe(true)
    await act(async () => { rejectDefinition?.({ code: 'ide-language/failed' }) })
    expect(screen.queryByRole('alert')).toBeNull()
    view.update(b.owner)
    let resolveTab: ((result: RemoteResult<IdeLanguageLocations>) => void) | undefined
    b.definition.mockReturnValueOnce(new Promise(resolve => { resolveTab = resolve }))
    fireEvent.click(screen.getByRole('button', { name: '转到定义' }))
    const tabSignal = b.definition.mock.calls.at(-1)?.[3]
    fireEvent.click(screen.getByRole('tab', { name: 'Git' }))
    expect(tabSignal?.aborted).toBe(true)
    await act(async () => { resolveTab?.({ ok: true, value: { locations: [], truncated: false } }) })
    fireEvent.click(screen.getByRole('tab', { name: '语言工具' }))
    expect(screen.getByText('选择一项语言查询')).not.toBeNull()
  })

  it('keeps truncated zero results distinct from empty success and deduplicates identical diagnostic locations', async () => {
    const b = await bench()
    b.definition.mockResolvedValueOnce({ ok: true, value: { locations: [], truncated: false } })
    b.diagnostics.mockResolvedValueOnce({ ok: true, value: { diagnostics: [], truncated: true } })
    b.render()
    fireEvent.click(screen.getByRole('tab', { name: '语言工具' }))
    fireEvent.click(screen.getByRole('button', { name: '转到定义' }))
    expect(await screen.findByText('没有找到定义')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '检查诊断' }))
    expect(await screen.findByText('部分结果已省略（超出工作区或主机上限）')).not.toBeNull()
    expect(screen.queryByText('没有诊断问题')).toBeNull()
    const error = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 'error' as const, message: 'duplicate error' }
    b.diagnostics.mockResolvedValueOnce({ ok: true, value: { diagnostics: [error, error], truncated: false } })
    fireEvent.click(screen.getByRole('button', { name: '检查诊断' }))
    await screen.findByText('duplicate error')
    expect(screen.getAllByRole('button', { name: '打开 C:/repo/a.ts:1:1' })).toHaveLength(1)
    expect(screen.getByText('错误')).not.toBeNull()
  })

  it('follows keyboard tabs and connects each tab to its panel', async () => {
    const b = await bench()
    b.render()
    const tab = screen.getByRole('tab', { name: 'Git' })
    tab.focus()
    fireEvent.keyDown(tab, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: '语言工具' })).toHaveProperty('tabIndex', 0)
    const panel = screen.getByRole('tabpanel')
    expect(panel.getAttribute('aria-labelledby')).toBe(screen.getByRole('tab', { name: '语言工具' }).id)
    for (const control of screen.getAllByRole('tab')) expect(document.getElementById(control.getAttribute('aria-controls') ?? '')).not.toBeNull()
  })

  it('re-registers only once after the declaring owner unloads and returns', async () => {
    const b = await bench()
    expect(b.rt.slots.entries(SLOT)).toHaveLength(1)
    await act(async () => { b.rt.root.release() })
    expect(b.rt.slots.entries(SLOT)).toHaveLength(0)
    await b.declareSlot()
    expect(b.rt.slots.entries(SLOT)).toHaveLength(1)
    expect(b.locale.bind('ideAuxiliary')('title')).toBe('工作区工具')
  })

  it('isolates sessions, aborts pending queries on dispose and remounts exactly once with locale ownership', async () => {
    const b = await bench(false)
    expect(b.rt.slots.entries(SLOT)).toHaveLength(0)
    await b.declareSlot()
    expect(b.rt.slots.entries(SLOT)).toHaveLength(1)
    const view = b.render()
    await act(async () => { b.locale.setLocale('en') })
    expect(screen.getByRole('button', { name: 'Refresh Git status' })).not.toBeNull()
    let resolveStatus: ((value: RemoteResult<IdeGitStatus>) => void) | undefined
    b.status.mockReturnValueOnce(new Promise(resolve => { resolveStatus = resolve }))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Git status' }))
    const signal = b.status.mock.calls[0]?.[1]
    await b.rt.sessions.add({ id: 'auxiliary-two' })
    const nextSession = b.rt.sessions.retainFor(b.rt.ctx, 'auxiliary-two' as SessionId)
    view.update(b.owner, { session: nextSession })
    expect(signal?.aborted).toBe(true)
    await act(async () => { resolveStatus?.({ ok: true, value: STATUS }) })
    expect(screen.queryByText('feature/editor')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Git status' }))
    await screen.findByText('feature/editor')
    expect(b.status).toHaveBeenLastCalledWith(nextSession.sessionId, expect.any(AbortSignal))
    let disposeStatus: ((value: RemoteResult<IdeGitStatus>) => void) | undefined
    b.status.mockReturnValueOnce(new Promise(resolve => { disposeStatus = resolve }))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Git status' }))
    const disposingSignal = b.status.mock.calls.at(-1)?.[1]
    await b.feature.dispose()
    expect(disposingSignal?.aborted).toBe(true)
    expect(b.rt.slots.entries(SLOT)).toHaveLength(0)
    expect(b.locale.bind('ideAuxiliary')('title')).toBe('title')
    await act(async () => { disposeStatus?.({ ok: true, value: STATUS }) })
    await b.rt.mount(plugin)
    expect(b.rt.slots.entries(SLOT)).toHaveLength(1)
    expect(screen.queryByText('feature/editor')).toBeNull()
    expect(screen.getByRole('button', { name: 'Refresh Git status' })).not.toBeNull()
  })
})
