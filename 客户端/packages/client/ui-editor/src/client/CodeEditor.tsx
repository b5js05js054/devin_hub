import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type * as Monaco from 'monaco-editor'
import type { Hunk } from './hunks.ts'
import css from './CodeEditor.module.css'

/** Height of the review strip pinned above each changed block. */
const ZONE_HEIGHT = 30

/**
 * Lift the view-zone layer above Monaco's line layer, which otherwise swallows the
 * strip's pointer events; the layer itself stays transparent to input.
 * @param editor - the modified-side editor.
 */
function layerZones(editor: Monaco.editor.ICodeEditor): void {
  const layer = editor.getDomNode()?.querySelector('.view-zones')
  if (!(layer instanceof HTMLElement)) return
  layer.style.zIndex = '5'
  layer.style.pointerEvents = 'none'
}

/** Props of the Monaco-backed text surface. */
export interface CodeEditorProps {
  readonly path: string
  /** Text the user last accepted; the read-only side of the inline diff. */
  readonly baseline: string
  /** Current editable draft, including unsaved user edits. */
  readonly text: string
  /** Whether disk has pending Agent changes, independently of edits to the draft. */
  readonly reviewing: boolean
  /** Actionable Agent blocks in disk line numbers, empty while the draft is dirty. */
  readonly hunks: readonly Hunk[]
  readonly dark: boolean
  /** Location requested by a workspace content search. */
  readonly reveal: { readonly path: string; readonly line: number; readonly column: number; readonly revision: number } | undefined
  readonly onChange: (text: string) => void
  readonly onSave: () => void
  /**
   * Render the review controls of one changed block.
   * @param hunk - the block the strip belongs to.
   * @param index - block position in the file.
   * @returns the strip contents.
   */
  readonly renderHunkActions: (hunk: Hunk, index: number) => ReactNode
}

/** One file's models and the view state saved while another file is shown. */
interface Entry {
  reveal: number | undefined
  original?: Monaco.editor.ITextModel
  readonly modified: Monaco.editor.ITextModel
  readonly listener: Monaco.IDisposable
  readonly finishingReviews: Set<Promise<void>>
  view: Monaco.editor.ICodeEditorViewState | null
}

interface Widget {
  readonly editor: Monaco.editor.IStandaloneCodeEditor
  readonly diff: Monaco.editor.IStandaloneDiffEditor | undefined
  readonly saveKey: Monaco.IDisposable
}

interface Surface {
  readonly api: Api
  readonly entries: Map<string, Entry>
  nextModel: number
  widget?: Widget
  shown?: Entry
  review?: Monaco.editor.IDiffEditorViewModel
}

/** Open files whose models stay alive; the least recently shown is disposed beyond this. */
const MAX_MODELS = 20

type Api = typeof Monaco
let apiPromise: Promise<Api> | undefined

function loadMonaco(): Promise<Api> {
  apiPromise ??= import('./monaco.ts').then(module => module.monaco)
  return apiPromise
}

function createWidget(api: Api, host: HTMLElement, reviewing: boolean, dark: boolean, save: () => void): Widget {
  const options: Monaco.editor.IStandaloneEditorConstructionOptions = {
    automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false,
    wordWrap: 'off', theme: dark ? 'vs-dark' : 'vs', fontSize: 13,
  }
  const diff = reviewing ? api.editor.createDiffEditor(host, {
    ...options, renderSideBySide: false, compactMode: true, diffAlgorithm: 'legacy', originalEditable: false,
    renderOverviewRuler: false, renderIndicators: false, glyphMargin: false, lineDecorationsWidth: 0,
  }) : undefined
  const editor = diff?.getModifiedEditor() ?? api.editor.create(host, { ...options, model: null, folding: true })
  const saveKey = editor.onKeyDown((event) => {
    if (event.equals(api.KeyMod.CtrlCmd | api.KeyCode.KeyS)) {
      event.preventDefault()
      event.stopPropagation()
      save()
    }
  })
  return { editor, diff, saveKey }
}

function disposeWidget({ editor, diff, saveKey }: Widget): void {
  saveKey.dispose()
  const widget = diff ?? editor
  widget.setModel(null)
  widget.dispose()
}

function finishReview(surface: Surface): void {
  const { review, shown } = surface
  if (review === undefined || shown === undefined) return
  delete surface.review
  // Monaco's worker still needs both text models while the last diff is running.
  const finished = review.waitForDiff().then(() => {
    review.dispose()
    shown.finishingReviews.delete(finished)
  })
  shown.finishingReviews.add(finished)
}

function disposeEntry(entry: Entry): void {
  entry.listener.dispose()
  const disposeModels = (): void => {
    entry.original?.dispose()
    entry.modified.dispose()
  }
  if (entry.finishingReviews.size === 0) disposeModels()
  else void Promise.all(entry.finishingReviews).then(disposeModels)
}

/**
 * Make `model` hold `text` by replacing only the differing middle, so the undo stack and cursor survive.
 * @param model - the model to update.
 * @param text - the wanted content.
 */
function replaceText(model: Monaco.editor.ITextModel, text: string): void {
  const old = model.getValue()
  if (old === text) return
  let start = 0
  const max = Math.min(old.length, text.length)
  while (start < max && old.charCodeAt(start) === text.charCodeAt(start)) start++
  let end = 0
  while (end < max - start && old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++
  const from = model.getPositionAt(start)
  const to = model.getPositionAt(old.length - end)
  const range = { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column }
  model.pushEditOperations([], [{ range, text: text.slice(start, text.length - end) }], () => null)
}

/**
 * Edit a file in a foldable editor, or review pending Agent edits in an inline diff.
 * @param props - both texts, blocks to review, theme, and edit/save callbacks.
 * @returns the editor host element.
 */
export function CodeEditor(props: CodeEditorProps): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const live = useRef(props)
  live.current = props
  const surface = useRef<Surface | undefined>(undefined)
  const scope = useId()
  const marks = useRef<Monaco.editor.IEditorDecorationsCollection | undefined>(undefined)
  const zones = useRef<string[]>([])
  const applying = useRef(false)
  const [strips, setStrips] = useState<Array<{ node: HTMLDivElement; hunk: Hunk }>>([])

  function entryFor(mounted: Surface, path: string): Entry {
    const known = mounted.entries.get(path)
    if (known !== undefined) {
      mounted.entries.delete(path)
      mounted.entries.set(path, known)
      return known
    }
    // The path selects the language. A fresh fragment isolates parallel or recently evicted models.
    const uri = mounted.api.Uri.file(path.replaceAll('\\', '/')).with({ scheme: 'inmemory', fragment: `${scope}/${++mounted.nextModel}` })
    const modified = mounted.api.editor.createModel(live.current.text, undefined, uri)
    const listener = modified.onDidChangeContent(() => {
      if (!applying.current && mounted.shown?.modified === modified) live.current.onChange(modified.getValue())
    })
    const entry: Entry = { reveal: undefined, modified, listener, finishingReviews: new Set(), view: null }
    mounted.entries.set(path, entry)
    for (const [key, old] of mounted.entries) {
      if (mounted.entries.size <= MAX_MODELS) break
      if (old === mounted.shown) continue
      disposeEntry(old)
      mounted.entries.delete(key)
    }
    return entry
  }

  function clearReview(editor: Monaco.editor.ICodeEditor): void {
    marks.current?.clear()
    marks.current = undefined
    if (zones.current.length === 0) return
    editor.changeViewZones((accessor) => { for (const id of zones.current) accessor.removeZone(id) })
    zones.current = []
    setStrips([])
  }

  function showReview(api: Api, editor: Monaco.editor.ICodeEditor, hunks: readonly Hunk[]): void {
    marks.current = editor.createDecorationsCollection(hunks.map((hunk) => {
      const from = Math.max(hunk.modifiedStart, 1)
      const to = Math.max(hunk.modifiedEnd, from)
      return {
        range: new api.Range(from, 1, to, 1),
        options: { isWholeLine: true, linesDecorationsClassName: (hunk.modifiedEnd === 0 ? css.barRemoved : css.barAdded) ?? '' },
      }
    }))
    const hosts = hunks.map((hunk) => {
      const node = document.createElement('div')
      node.className = css.strip ?? ''
      return { node, hunk }
    })
    editor.changeViewZones((accessor) => {
      zones.current = hosts.map(({ node, hunk }) => accessor.addZone({
        afterLineNumber: hunk.modifiedEnd === 0 ? hunk.modifiedStart : Math.max(hunk.modifiedStart - 1, 0),
        domNode: node,
        heightInPx: ZONE_HEIGHT,
      }))
    })
    layerZones(editor)
    setStrips(hosts)
  }

  function sync(): void {
    const mounted = surface.current
    if (mounted === undefined || host.current === null) return
    const { api } = mounted
    const { path, text, baseline, reviewing, hunks, reveal, dark } = live.current
    const entry = entryFor(mounted, path)
    let widget = mounted.widget
    const switchingMode = widget === undefined || (widget.diff !== undefined) !== reviewing
    const switchingFile = mounted.shown !== entry
    const refocus = switchingMode && widget?.editor.hasTextFocus()
    if (widget !== undefined && (switchingMode || switchingFile)) {
      if (mounted.shown !== undefined) mounted.shown.view = widget.editor.saveViewState()
      finishReview(mounted)
      clearReview(widget.editor)
      if (switchingMode) { disposeWidget(widget); widget = undefined }
    }
    if (widget === undefined) {
      widget = createWidget(api, host.current, reviewing, dark, () => { live.current.onSave() })
      mounted.widget = widget
    }
    const { editor, diff } = widget
    applying.current = true
    try {
      replaceText(entry.modified, text)
      if (diff !== undefined) {
        const original = entry.original ??= api.editor.createModel(baseline, entry.modified.getLanguageId())
        replaceText(original, baseline)
        if (switchingFile || switchingMode) {
          mounted.review = diff.createViewModel({ original, modified: entry.modified })
          diff.setModel(mounted.review)
        }
      } else if (switchingFile || switchingMode) {
        editor.setModel(entry.modified)
      }
      if (switchingFile || switchingMode) {
        mounted.shown = entry
        if (entry.view !== null) editor.restoreViewState(entry.view)
        if (refocus) editor.focus()
      }
    } finally {
      applying.current = false
    }
    if (diff !== undefined) {
      clearReview(editor)
      if (hunks.length > 0) showReview(api, editor, hunks)
    }
    if (reveal?.path === path && entry.reveal !== reveal.revision) {
      entry.reveal = reveal.revision
      editor.setPosition({ lineNumber: reveal.line, column: reveal.column })
      editor.revealPositionInCenter({ lineNumber: reveal.line, column: reveal.column })
      editor.focus()
    }
  }

  useEffect(() => {
    let disposed = false
    void loadMonaco().then((api) => {
      if (disposed || host.current === null) return
      surface.current = { api, entries: new Map(), nextModel: 0 }
      sync()
    })
    return () => {
      disposed = true
      const mounted = surface.current
      surface.current = undefined
      if (mounted !== undefined) {
        finishReview(mounted)
        if (mounted.widget !== undefined) disposeWidget(mounted.widget)
        for (const entry of mounted.entries.values()) disposeEntry(entry)
      }
      marks.current = undefined
      zones.current = []
    }
  }, [])

  useEffect(sync, [props.path, props.text, props.baseline, props.reviewing, props.hunks, props.reveal])
  useEffect(() => { surface.current?.api.editor.setTheme(props.dark ? 'vs-dark' : 'vs') }, [props.dark])

  return (
    <>
      <div ref={host} className={css.host} data-code-editor={props.path} />
      {strips.map(({ node, hunk }, index) => createPortal(props.renderHunkActions(hunk, index), node, index))}
    </>
  )
}
