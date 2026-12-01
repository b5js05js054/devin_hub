// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CodeEditor, type CodeEditorProps } from '../src/client/CodeEditor.tsx'
import { monaco } from '../src/client/monaco.ts'

vi.hoisted(() => {
  // jsdom's Safari-like UA enables an unrelated async clipboard workaround on every keydown.
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/130.0.0.0')
  Object.defineProperty(document, 'queryCommandSupported', { configurable: true, value: () => false })
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }))
  const canvas = {
    measureText: (text: string) => ({ width: text.length * 8 }),
    clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
  }
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => canvas })
})

const source = 'function run() {\n  return 1\n}\nrun()'
const changed = source.replace('1', '2')
const hunk = { originalStart: 2, originalEnd: 2, modifiedStart: 2, modifiedEnd: 2 }

async function open(overrides: Partial<CodeEditorProps> = {}) {
  let props: CodeEditorProps = {
    path: '/src/run.ts', baseline: source, text: source, reviewing: false, hunks: [], dark: false, reveal: undefined,
    onChange: vi.fn(), renderHunkActions: () => <button>Accept change</button>, ...overrides,
  }
  const view = render(<CodeEditor {...props} />)
  const editor = () => monaco.editor.getDiffEditors().find(diff => diff.getModel() !== null)?.getModifiedEditor()
    ?? monaco.editor.getEditors().find(item => item.getModel() !== null)!
  await waitFor(() => { expect(editor()).toBeDefined() })
  return {
    editor,
    show(patch: Partial<CodeEditorProps>) {
      props = { ...props, ...patch }
      view.rerender(<CodeEditor {...props} />)
    },
    unmount: view.unmount,
  }
}

// Word highlighting schedules an unrelated background search on every selection.
const highlights = monaco.editor.onDidCreateEditor((editor) => { editor.updateOptions({ occurrencesHighlight: 'off' }) })
afterAll(() => { highlights.dispose() })
beforeEach(() => { vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/130.0.0.0') })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('workspace code editor', () => {
  it('folds and unfolds code in the editable gutter, including a user-only draft', async () => {
    const view = await open({ text: changed })
    const editor = view.editor()
    expect(editor.getAction('editor.fold')?.isSupported()).toBe(true)
    expect(editor.getLayoutInfo().decorationsWidth).toBeGreaterThan(0)
    const expanded = editor.getTopForLineNumber(4)
    await editor.getAction('editor.fold')!.run()
    expect(editor.getTopForLineNumber(4)).toBeLessThan(expanded)
    await editor.getAction('editor.unfold')!.run()
    expect(editor.getTopForLineNumber(4)).toBe(expanded)
  })

  it('uses the file language for highlighting and toggle-line-comment', async () => {
    const view = await open({ path: 'C:\\dir.ts\\.bashrc', baseline: 'echo ok', text: 'echo ok' })
    const editor = view.editor()
    await editor.getAction('editor.action.commentLine')!.run()
    expect(editor.getValue()).toBe('# echo ok')
    expect(monaco.editor.tokenize(editor.getValue(), editor.getModel()!.getLanguageId())[0]![0]!.type).toMatch(/^comment/)
  })

  it('keeps the draft, undo history, selection and typing focus across tabs and Agent review', async () => {
    const onChange = vi.fn()
    const applicationShortcut = vi.fn()
    document.addEventListener('keydown', applicationShortcut)
    onTestFinished(() => { document.removeEventListener('keydown', applicationShortcut) })
    const view = await open({ onChange })
    const editor = view.editor()
    const model = editor.getModel()!
    editor.setPosition({ lineNumber: 2, column: 10 })
    editor.focus()
    editor.trigger('keyboard', 'type', { text: '0' })
    editor.pushUndoStop()
    const draft = model.getValue()
    const cursor = editor.getPosition()
    expect(onChange).toHaveBeenLastCalledWith(draft)
    view.show({ text: draft })
    expect(monaco.editor.getDiffEditors().some(diff => diff.getModel() !== null)).toBe(false)
    fireEvent.keyDown(document.activeElement!, { key: 's', code: 'KeyS', keyCode: 83, ctrlKey: true })
    expect(applicationShortcut).toHaveBeenCalledOnce()

    view.show({ path: '/b.txt', text: 'other', baseline: 'other' })
    view.show({ path: '/src/run.ts', text: draft, baseline: changed, reviewing: true, hunks: [hunk] })
    const review = monaco.editor.getDiffEditors().find(diff => diff.getModel() !== null)!
    expect(review.getModel()!.modified).toBe(model)
    expect(review.getModel()!.original.getValue()).toBe(changed)
    expect(screen.getByText('Accept change').tagName).toBe('BUTTON')
    expect(view.editor().getPosition()).toEqual(cursor)
    expect(view.editor().hasTextFocus()).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 's', code: 'KeyS', keyCode: 83, ctrlKey: true })
    expect(applicationShortcut).toHaveBeenCalledTimes(2)
    view.show({ hunks: [] })
    expect(screen.queryByText('Accept change')).toBeNull()
    expect(review.getModel()!.modified).toBe(model)

    view.show({ reviewing: false })
    expect(view.editor().getAction('editor.fold')?.isSupported()).toBe(true)
    expect(view.editor().getModel()).toBe(model)
    expect(view.editor().getPosition()).toEqual(cursor)
    expect(view.editor().hasTextFocus()).toBe(true)
    view.editor().trigger('keyboard', 'undo', null)
    expect(model.getValue()).toBe(source)
    view.unmount()
    expect(monaco.editor.getEditors()).toHaveLength(0)
    await waitFor(() => { expect(monaco.editor.getModels()).toHaveLength(0) })
  })

  it('closes an in-flight review immediately and releases its models when Monaco finishes', async () => {
    const view = await open()
    view.show({ text: changed, reviewing: true, hunks: [hunk] })
    expect(view.editor().getValue()).toBe(changed)
    view.unmount()
    expect(monaco.editor.getEditors()).toHaveLength(0)
    await waitFor(() => { expect(monaco.editor.getModels()).toHaveLength(0) })
  })

  it('keeps recently visited models and evicts the oldest ordinary file', async () => {
    const view = await open({ path: '/0.ts' })
    const recent = view.editor().getModel()!
    view.show({ path: '/1.ts' })
    const oldest = view.editor().getModel()!
    for (let i = 2; i < 20; i++) view.show({ path: `/${i}.ts` })
    view.show({ path: '/0.ts' })
    view.show({ path: '/20.ts' })
    expect(oldest.isDisposed()).toBe(true)
    expect(recent.isDisposed()).toBe(false)
    expect(monaco.editor.getModels()).toHaveLength(20)
    view.unmount()
    expect(monaco.editor.getModels()).toHaveLength(0)
  })

  it('publishes exact half-open selections from the editable draft, including empty and oversized states', async () => {
    const selections: Parameters<NonNullable<CodeEditorProps['onSelection']>>[0][] = []
    const view = await open({ text: changed, onSelection: value => { selections.push(value) } })
    view.editor().setSelection({ startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 11 })
    expect(selections.at(-1)).toEqual({ kind: 'selected', path: '/src/run.ts', startLine: 2, startColumn: 3, endLine: 2, endColumn: 11, text: 'return 2' })
    view.editor().setPosition({ lineNumber: 3, column: 1 })
    expect(selections.at(-1)).toMatchObject({ kind: 'empty', path: '/src/run.ts', line: 3, column: 1 })
    view.show({ text: 'x'.repeat(40_000) })
    view.editor().setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 40_001 })
    expect(selections.at(-1)).toEqual({ kind: 'too-large', path: '/src/run.ts' })
  })

  it('reveals a requested range and reports a limited restorable cursor and scroll view', async () => {
    const views: Parameters<NonNullable<CodeEditorProps['onView']>>[0][] = []
    const view = await open({ onView: value => { views.push(value) }, reveal: { path: '/src/run.ts', line: 2, column: 3, endLine: 2, endColumn: 11, revision: 1 } })
    expect(view.editor().getSelection()).toMatchObject({ startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 11 })
    view.editor().setPosition({ lineNumber: 3, column: 1 })
    expect(views.at(-1)).toMatchObject({ line: 3, column: 1 })
    view.unmount()
    const restored = await open({ initialView: { line: 3, column: 1, scrollTop: 0, scrollLeft: 0 } })
    expect(restored.editor().getPosition()).toEqual({ lineNumber: 3, column: 1 })
  })

  it('applies each search reveal once and leaves focus outside the editor on a background view change', async () => {
    const path = '/src/run.ts'
    const reveal = { path, line: 2, column: 3, revision: 1 }
    const view = await open({ path, reveal })
    expect(view.editor().getPosition()).toEqual({ lineNumber: 2, column: 3 })
    expect(view.editor().hasTextFocus()).toBe(true)
    view.editor().setPosition({ lineNumber: 3, column: 1 })
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      outside.focus()
      view.show({ reveal: { ...reveal }, reviewing: true, baseline: changed, hunks: [hunk] })
      expect(view.editor().getPosition()).toEqual({ lineNumber: 3, column: 1 })
      expect(document.activeElement).toBe(outside)
      view.show({ reveal: { ...reveal, line: 4, column: 1, revision: 2 } })
      expect(view.editor().getPosition()).toEqual({ lineNumber: 4, column: 1 })
      expect(view.editor().hasTextFocus()).toBe(true)
    } finally {
      outside.remove()
    }
  })
})
