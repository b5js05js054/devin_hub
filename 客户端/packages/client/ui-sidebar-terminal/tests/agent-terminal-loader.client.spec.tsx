// @vitest-environment jsdom
/** Terminal tabs cross the actual Host, generated Remote, Loader, Sidebar and TerminalView. */
import { act, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ITerminalOptions } from '@xterm/xterm'
import { terminalFixture } from './agent-terminal-fixture.tsx'

class DomTerminal {
  readonly textarea = document.createElement('textarea')
  readonly output = document.createElement('pre')
  readonly parser = { registerOscHandler: () => ({ dispose() {} }) }
  constructor(readonly options: ITerminalOptions) {}
  open(node: HTMLElement) { node.append(this.output, this.textarea) }
  loadAddon() {}
  onData(listener: (data: string) => void) {
    const input = () => { if (this.options.disableStdin !== true) listener(this.textarea.value) }
    this.textarea.addEventListener('input', input)
    return { dispose: () => { this.textarea.removeEventListener('input', input) } }
  }
  onRender() { return { dispose() {} } }
  reset() { this.output.textContent = '' }
  resize() {}
  write(data: string, accepted: () => void) { this.output.textContent += data; accepted() }
  focus() {}
  dispose() { this.textarea.remove(); this.output.remove() }
}

// jsdom has no terminal canvas or glyph measurement; Host screen processing and every business module stay real.
vi.mock('@xterm/xterm', () => ({ Terminal: DomTerminal }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { proposeDimensions() { return { cols: 90, rows: 25 } } } }))

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() })
  if (HTMLElement.prototype.getAnimations === undefined) {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', { configurable: true, value: () => [] })
  }
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('baseline mounts the real sidebar and attaches a manually opened user terminal through generated Remote', async () => {
  const fixture = await terminalFixture()
  const window = await fixture.openWindow()
  expect(window.view.getByRole('heading', { name: 'Terminal conversation' })).toBeDefined()
  expect(window.ctx.slots.entries('sidebar.right.pane.tab').some(entry => entry.options.key === '@deepseek-ai/dsh-client-ui-sidebar-terminal')).toBe(true)
  await act(async () => { window.ctx.sidebarRight.openTabIn(fixture.host.agent.id, 'terminal') })
  await waitFor(() => { expect(window.view.getByRole('textbox', { name: 'Terminal' })).toBeDefined() })
  await waitFor(() => { expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)).toMatchObject([{ state: 'running' }]) })
  expect(window.tabs()).toHaveLength(1)
  expect(fixture.host.processes.allocations).toHaveLength(1)
  expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)[0]?.origin).not.toBe('agent')
}, 120_000)

it('opens one Agent terminal automatically from its committed roster without allocating a user replacement', async () => {
  const fixture = await terminalFixture()
  const window = await fixture.openWindow()
  expect(window.view.getByRole('heading', { name: 'Terminal conversation' })).toBeDefined()
  const result = await fixture.host.call('terminal_open', { type: 'panel', name: 'Visible Agent task' })
  expect(result.isError, JSON.stringify(result.content)).toBe(false)
  expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)).toMatchObject([
    { title: 'Visible Agent task', origin: 'agent', control: 'agent', state: 'running' },
  ])
  await waitFor(() => { expect(window.tabs()).toHaveLength(1) })
  await waitFor(() => { expect(window.view.getByRole('textbox', { name: 'Terminal' })).toBeDefined() })
  expect(fixture.host.processes.allocations).toHaveLength(1)
  expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)[0]?.control).toBe('agent')
}, 120_000)

it('shows Agent source and irreversible first-input warning in both locales and keeps Host mutation denial after human input', async () => {
  const fixture = await terminalFixture()
  const result = await fixture.host.call('terminal_open', { type: 'panel', name: 'Takeover task' })
  expect(result.isError, JSON.stringify(result.content)).toBe(false)
  const info = fixture.host.ctx.terminalController.list(fixture.host.agent.id)[0]
  if (info === undefined) throw new Error('Host terminal_open did not commit a terminal')
  const window = await fixture.openWindow({ header: false })
  await act(async () => { window.ctx.sidebarRight.openTabIn(fixture.host.agent.id, 'terminal', { params: { terminalId: info.id } }) })
  await waitFor(() => { expect(window.view.getByRole('textbox', { name: 'Terminal' })).toBeDefined() })
  expect(window.view.getByText('Started by Agent')).toBeDefined()
  expect(window.view.getByText('Your first input permanently takes control. The Agent can then only read this terminal.')).toBeDefined()
  await act(async () => { window.ctx.locale.setLocale('zh') })
  expect(window.view.getByText('由 Agent 启动')).toBeDefined()
  expect(window.view.getByText('首次输入将永久接管；此后 Agent 只能读取此终端。')).toBeDefined()
  const tab = window.tabs()[0]
  if (tab === undefined) throw new Error('Manually restored terminal tab is absent')
  const model = window.ctx.webTerminals.view(fixture.host.agent.id, tab.id, tab.contentId, info.id)
  await waitFor(() => { expect(model.state.getSnapshot().writable).toBe(true) })
  model.resize(100, 30)
  await waitFor(() => { expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)[0]?.cols).toBe(100) })
  expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)[0]?.control).toBe('agent')
  model.write('')
  expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)[0]?.control).toBe('agent')
  await act(async () => { model.write('human-input\r') })
  await waitFor(() => { expect(fixture.host.ctx.terminalController.list(fixture.host.agent.id)[0]?.control).toBe('user') })
  const registry = fixture.host.ctx.terminals.list(fixture.host.agent)[0]
  if (registry === undefined) throw new Error('Panel registry terminal is absent')
  for (const [name, args] of [
    ['terminal_send', { sessionId: registry.sessionId, text: 'MUST_NOT_WRITE' }],
    ['terminal_signal', { sessionId: registry.sessionId, signal: 'SIGINT' }],
    ['terminal_close', { sessionId: registry.sessionId }],
  ] as const) expect(await fixture.host.call(name, args)).toMatchObject({ isError: true, error: { info: { code: 'TERMINAL_USER_CONTROL' } } })
  expect(window.tabs()).toHaveLength(1)
  expect(fixture.host.processes.allocations[0]?.handle.ended).toBe(false)
}, 120_000)
