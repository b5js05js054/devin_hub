/**
 * Per-Session IDE state: the file tree's levels and expansion, the open editor
 * tabs, and for every opened file the text last accepted (`baseline`), the text
 * last seen on disk (`disk`) and the unsaved draft. A file whose `disk` differs
 * from its `baseline` is an Agent edit awaiting review.
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import type { WorkspaceDirectoryEntry } from '@deepseek-ai/dsh-api-workspace-files/types'
import { rebaseOwnEdit } from './hunks.ts'
import { applyLanguageDrafts, type LanguageDraftTransaction } from './auxiliary/LanguageTools/drafts.ts'
import type { IdeLocation, IdeView } from './ide-types.ts'

/** One directory's listing state. */
export type LevelState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly entries: readonly WorkspaceDirectoryEntry[]; readonly truncated: boolean }
  | { readonly kind: 'failed'; readonly failure: RemoteFailure }

/** One opened file. */
export interface OpenFile {
  /** Document generation checked before applying a reviewed language edit. */
  readonly editRevision?: number
  readonly path: string
  readonly name: string
  readonly status: 'loading' | 'ready' | 'failed'
  /** Last accepted text; the left side of a review. */
  readonly baseline: string
  /** Text most recently read from disk; the right side of a review. */
  readonly disk: string
  /** Editor text; equals `disk` while nothing is unsaved. */
  readonly draft: string
  /**
   * Opaque Host freshness token of the disk text the draft derives from, required by the next
   * save. It stays behind `diskVersion` while the disk changed under unsaved edits, so that save
   * is refused instead of overwriting the change.
   */
  readonly version: string
  /** Opaque Host freshness token of `disk`. */
  readonly diskVersion: string
  /** A draft save preserves subsequent typing. A review write can update an untouched draft. */
  readonly saving: false | 'draft' | 'review'
  /** Blob URL of an image file; such a file is previewed, never edited or watched. */
  readonly image?: string
  /**
   * `stale`: the disk changed under unsaved edits, or a save was refused for it. `save`: a save
   * failed otherwise. `read`: the file could not be read; `status` tells a first read from a reread.
   */
  readonly error?: 'save' | 'stale' | 'read' | undefined
  /** Code and message from the last failed read; cleared by a successful read. */
  readonly readFailure?: { readonly code: string; readonly message: string } | undefined
}

/** Live workspace tabs; parked drafts remain memory-only when this Session changes its root. */
interface WorkspaceTabs {
  tabs: string[]
  active: string | undefined
  files: Record<string, OpenFile>
  views: Record<string, IdeView>
  recentlyClosed: string[]
  history: IdeLocation[]
  historyIndex: number
}

/** Whole IDE state of one Session. */
export interface IdeState {
  /** Monotonic across document reopen and workspace switches in this IDE. */
  languageRevision?: number
  root: string | undefined
  scope: string | undefined
  parked: Record<string, WorkspaceTabs>
  views: Record<string, IdeView>
  recentlyClosed: string[]
  reveal: (IdeLocation & { readonly revision: number }) | undefined
  history: IdeLocation[]
  historyIndex: number
  levels: Record<string, LevelState>
  expanded: string[]
  tabs: string[]
  active: string | undefined
  files: Record<string, OpenFile>
  filesCollapsed: boolean
  agentCollapsed: boolean
  filesWidth: number
  agentWidth: number
  terminalOpen: boolean
  terminalHeight: number
  /** Keys of the terminals opened in the bottom panel, in tab order. */
  terminals: string[]
  terminal: string | undefined
  /** Extra Agent conversations opened beside the Session's own; the Session's own is `agent === undefined`. */
  agents: string[]
  agent: string | undefined
  /** File-tree rows currently selected (files and folders), in selection order. */
  selected: string[]
  /** Row a Shift-click range extends from. */
  anchor: string | undefined
}

type Draft = IdeState

/** The IDE store's complete write set. */
type IdeActions = {
  rooted: (d: Draft, root: string | undefined, scope?: string) => void
  historyStepped: (d: Draft, direction: -1 | 1) => void
  viewed: (d: Draft, path: string, view: IdeView) => void
  revealed: (d: Draft, location: IdeLocation) => void
  loading: (d: Draft, path: string) => void
  loaded: (d: Draft, path: string, entries: readonly WorkspaceDirectoryEntry[], truncated: boolean) => void
  failed: (d: Draft, path: string, failure: RemoteFailure) => void
  toggled: (d: Draft, path: string) => void
  expandedAt: (d: Draft, path: string) => void
  opened: (d: Draft, path: string, name: string) => void
  activated: (d: Draft, path: string) => void
  closed: (d: Draft, path: string) => void
  fileRead: (d: Draft, file: OpenFile) => void
  fileFailed: (d: Draft, path: string, failure?: OpenFile['readFailure']) => void
  disk: (d: Draft, path: string, disk: string, version: string) => void
  saved: (d: Draft, path: string, text: string, version: string, replaces: string | undefined) => void
  draftReset: (d: Draft, path: string) => void
  edited: (d: Draft, path: string, draft: string) => void
  languageEdited: (d: Draft, transaction: LanguageDraftTransaction) => void
  baselineSet: (d: Draft, path: string, baseline: string) => void
  baselineFromDisk: (d: Draft, path: string) => void
  saving: (d: Draft, path: string, saving: OpenFile['saving'], error?: 'save' | 'stale') => void
  layout: (d: Draft, patch: Partial<Pick<IdeState, 'filesCollapsed' | 'agentCollapsed' | 'filesWidth' | 'agentWidth' | 'terminalOpen' | 'terminalHeight'>>) => void
  selection: (d: Draft, paths: string[], anchor: string | undefined) => void
  agentAdded: (d: Draft, id: string) => void
  agentActivated: (d: Draft, id: string | undefined) => void
  agentClosed: (d: Draft, id: string) => void
  terminalAdded: (d: Draft, key: string) => void
  terminalActivated: (d: Draft, key: string) => void
  terminalClosed: (d: Draft, key: string) => void
}

/** Narrow `files[path]` for writers that only run on an opened file. */
function fileOf(d: Draft, path: string): { -readonly [K in keyof OpenFile]: OpenFile[K] } | undefined {
  return d.files[path]
}

/** localStorage key for the persisted panel layout (collapse flags and widths). */
const LAYOUT_KEY = 'dsh.ide.layout'

type LayoutPrefs = Pick<IdeState, 'filesCollapsed' | 'agentCollapsed' | 'filesWidth' | 'agentWidth' | 'terminalHeight'>

const DEFAULT_LAYOUT: LayoutPrefs = { filesCollapsed: false, agentCollapsed: false, filesWidth: 260, agentWidth: 420, terminalHeight: 240 }

/** Read the saved layout; any missing, corrupt, or out-of-range field falls back to its default. */
function readLayout(): LayoutPrefs {
  if (typeof localStorage === 'undefined') return DEFAULT_LAYOUT
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    const stored: unknown = raw === null ? undefined : JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null) return DEFAULT_LAYOUT
    const record = stored as Record<string, unknown>
    const flag = (key: 'filesCollapsed' | 'agentCollapsed'): boolean => typeof record[key] === 'boolean' ? record[key] : DEFAULT_LAYOUT[key]
    const size = (key: 'filesWidth' | 'agentWidth' | 'terminalHeight'): number => {
      const value = record[key]
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : DEFAULT_LAYOUT[key]
    }
    return { filesCollapsed: flag('filesCollapsed'), agentCollapsed: flag('agentCollapsed'), filesWidth: size('filesWidth'), agentWidth: size('agentWidth'), terminalHeight: size('terminalHeight') }
  } catch {
    return DEFAULT_LAYOUT
  }
}

/** Save the layout preferences; storage failures (quota, privacy mode) are ignored. */
function writeLayout(d: LayoutPrefs): void {
  if (typeof localStorage === 'undefined') return
  try {
    const { filesCollapsed, agentCollapsed, filesWidth, agentWidth, terminalHeight } = d
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ filesCollapsed, agentCollapsed, filesWidth, agentWidth, terminalHeight }))
  } catch {
    // Persistence is best-effort; the in-memory layout stays authoritative.
  }
}

/** Paths and views are browser preference data, not a second saved document. */
function tabsKey(scope: string, root: string): string {
  return `dsh.ide.tabs.v1.${encodeURIComponent(scope)}.${encodeURIComponent(root)}`
}

function contained(path: string, root: string): boolean {
  const value = path.replaceAll('\\', '/')
  const base = root.replaceAll('\\', '/').replace(/\/+$/, '')
  return value.length <= 4_096 && value.startsWith(`${base}/`) && !value.split('/').some(part => part === '..' || part === '.') && !/[\u0000-\u001f]/.test(value)
}

function emptyTabs(): WorkspaceTabs {
  return { tabs: [], active: undefined, files: {}, views: {}, recentlyClosed: [], history: [], historyIndex: -1 }
}

function readTabs(scope: string | undefined, root: string): WorkspaceTabs {
  const result = emptyTabs()
  if (scope === undefined || typeof localStorage === 'undefined') return result
  try {
    const raw = localStorage.getItem(tabsKey(scope, root))
    if (raw === null || raw.length > 262_144) return result
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return result
    const record = value as Record<string, unknown>
    if (record.version !== 1 || !Array.isArray(record.tabs)) return result
    result.tabs = [...new Set(record.tabs.filter((path): path is string => typeof path === 'string' && contained(path, root)))].slice(0, 20)
    result.active = typeof record.active === 'string' && result.tabs.includes(record.active) ? record.active : result.tabs[0]
    const views = record.views
    for (const path of result.tabs) {
      result.files[path] = loadingFile(path, path.split(/[/\\]/).at(-1) ?? path)
      if (typeof views !== 'object' || views === null || !(path in views)) continue
      const view: unknown = (views as Record<string, unknown>)[path]
      if (typeof view !== 'object' || view === null) continue
      const fields = view as Record<string, unknown>
      const valid = (key: string, min: number, max: number): boolean => typeof fields[key] === 'number' && Number.isInteger(fields[key]) && fields[key] >= min && fields[key] <= max
      if (valid('line', 1, 1_000_000) && valid('column', 1, 1_000_000) && valid('scrollTop', 0, 100_000_000) && valid('scrollLeft', 0, 100_000_000)) {
        result.views[path] = { line: fields.line as number, column: fields.column as number, scrollTop: fields.scrollTop as number, scrollLeft: fields.scrollLeft as number }
      }
    }
  } catch (_error: unknown) {
    // Corrupt or unavailable browser preferences do not prevent opening the workspace.
  }
  return result
}

function rememberLocation(d: IdeState, location: IdeLocation): void {
  const previous = d.history[d.historyIndex]
  if (previous?.path === location.path && previous.line === location.line && previous.column === location.column) return
  d.history = [...d.history.slice(0, d.historyIndex + 1), location].slice(-50)
  d.historyIndex = d.history.length - 1
}

function writeTabs(d: IdeState): void {
  if (d.root === undefined || d.scope === undefined || typeof localStorage === 'undefined') return
  const tabs = d.tabs.filter(path => contained(path, d.root!)).slice(0, 20)
  const views = Object.fromEntries(tabs.flatMap(path => d.views[path] === undefined ? [] : [[path, d.views[path]]]))
  try {
    localStorage.setItem(tabsKey(d.scope, d.root), JSON.stringify({ version: 1, tabs, active: tabs.includes(d.active ?? '') ? d.active : tabs[0], views }))
  } catch (_error: unknown) {
    // Storage quota/privacy failures leave the live tabs and unsaved drafts unchanged.
  }
}

function loadingFile(path: string, name: string): OpenFile {
  return { path, name, status: 'loading', baseline: '', disk: '', draft: '', version: '', diskVersion: '', saving: false }
}

/**
 * Declare the IDE store; registered as an exclusive factory so every Session gets its own instance.
 * @returns the store handle.
 */
export function createIdeStore(): EngineStoreHandle<IdeState, IdeActions> {
  return defineStore({
    init: (): IdeState => ({
      root: undefined, scope: undefined, parked: {}, views: {}, recentlyClosed: [], reveal: undefined, history: [], historyIndex: -1, levels: {}, expanded: [], tabs: [], active: undefined, files: {},
      ...readLayout(), terminalOpen: false, terminals: [], terminal: undefined, agents: [], agent: undefined, selected: [], anchor: undefined,
    }),
    actions: {
      rooted: (d, root: string | undefined, scope?: string) => {
        if (d.root === root && d.scope === scope) return
        if (d.root !== undefined) {
          writeTabs(d)
          d.parked[tabsKey(d.scope ?? '', d.root)] = { tabs: d.tabs, active: d.active, files: d.files, views: d.views, recentlyClosed: d.recentlyClosed, history: d.history, historyIndex: d.historyIndex }
        }
        const key = root === undefined ? undefined : tabsKey(scope ?? '', root)
        const tabs = key === undefined ? emptyTabs() : d.parked[key] ?? readTabs(scope, root!)
        if (key !== undefined) delete d.parked[key]
        d.tabs = tabs.tabs
        d.active = tabs.active
        d.files = tabs.files
        d.views = tabs.views
        d.recentlyClosed = tabs.recentlyClosed
        d.history = tabs.history
        d.historyIndex = tabs.historyIndex
        d.reveal = undefined
        d.scope = scope
        d.root = root
        d.levels = {}
        d.expanded = root === undefined ? [] : [root]
        d.selected = []
        d.anchor = undefined
      },
      viewed: (d, path: string, view: IdeView) => {
        if (!d.tabs.includes(path)) return
        const previous = d.views[path]
        if (previous?.line === view.line && previous.column === view.column && previous.scrollTop === view.scrollTop && previous.scrollLeft === view.scrollLeft) return
        d.views[path] = { line: view.line, column: view.column, scrollTop: Math.round(view.scrollTop), scrollLeft: Math.round(view.scrollLeft) }
        const current = d.history[d.historyIndex]
        if (current?.path === path) d.history[d.historyIndex] = { path, line: view.line, column: view.column }
        writeTabs(d)
      },
      revealed: (d, location: IdeLocation) => {
        rememberLocation(d, location)
        d.reveal = { ...location, revision: (d.reveal?.revision ?? 0) + 1 }
      },
      historyStepped: (d, direction: -1 | 1) => {
        const index = d.historyIndex + direction
        const location = d.history[index]
        if (location === undefined) return
        d.historyIndex = index
        if (!d.tabs.includes(location.path)) d.tabs.push(location.path)
        d.files[location.path] ??= loadingFile(location.path, location.path.split(/[/\\]/).at(-1) ?? location.path)
        d.active = location.path
        d.reveal = { ...location, revision: (d.reveal?.revision ?? 0) + 1 }
        writeTabs(d)
      },
      loading: (d, path: string) => {
        if (d.levels[path]?.kind !== 'ready') d.levels[path] = { kind: 'loading' }
      },
      loaded: (d, path: string, entries: readonly WorkspaceDirectoryEntry[], truncated: boolean) => {
        d.levels[path] = { kind: 'ready', entries, truncated }
      },
      failed: (d, path: string, failure: RemoteFailure) => { d.levels[path] = { kind: 'failed', failure } },
      toggled: (d, path: string) => {
        d.expanded = d.expanded.includes(path) ? d.expanded.filter(value => value !== path) : [...d.expanded, path]
      },
      expandedAt: (d, path: string) => { if (!d.expanded.includes(path)) d.expanded.push(path) },
      opened: (d, path: string, name: string) => {
        if (!d.tabs.includes(path)) d.tabs.push(path)
        d.active = path
        d.files[path] ??= loadingFile(path, name)
        d.recentlyClosed = d.recentlyClosed.filter(value => value !== path)
        const view = d.views[path]
        rememberLocation(d, { path, line: view?.line ?? 1, column: view?.column ?? 1 })
        writeTabs(d)
      },
      activated: (d, path: string) => {
        if (!d.tabs.includes(path)) return
        d.active = path
        const view = d.views[path]
        rememberLocation(d, { path, line: view?.line ?? 1, column: view?.column ?? 1 })
        writeTabs(d)
      },
      closed: (d, path: string) => {
        const index = d.tabs.indexOf(path)
        if (index < 0) return
        d.tabs.splice(index, 1)
        d.recentlyClosed = [...d.recentlyClosed.filter(value => value !== path), path].slice(-20)
        delete d.files[path]
        if (d.active === path) d.active = d.tabs[Math.min(index, d.tabs.length - 1)]
        writeTabs(d)
      },
      fileRead: (d, file: OpenFile) => {
        if (!d.tabs.includes(file.path)) return
        d.languageRevision = (d.languageRevision ?? 0) + 1
        d.files[file.path] = { ...file, editRevision: d.languageRevision }
      },
      fileFailed: (d, path: string, failure?: OpenFile['readFailure']) => {
        const file = fileOf(d, path)
        if (file === undefined) return
        // A failed reread keeps the text already shown, with its unsaved edits, on screen.
        if (file.status !== 'ready') file.status = 'failed'
        file.error = 'read'
        file.readFailure = failure === undefined ? undefined : { code: failure.code, message: failure.message }
      },
      disk: (d, path: string, disk: string, version: string) => {
        const file = fileOf(d, path)
        if (file === undefined) return
        const current = file.version === file.diskVersion
        const followed = file.saving !== 'draft' && current && file.draft === file.disk
        const changed = disk !== file.disk
        file.disk = disk
        file.diskVersion = version
        file.readFailure = undefined
        if (followed || file.draft === disk || (current && !changed)) {
          if (followed) file.draft = disk
          file.version = version
          file.error = undefined
        } else if (!file.saving) {
          // Unsaved edits made against older text: `version` stays behind so a save cannot overwrite the change.
          // While a save is in flight its own result settles this; the reread may be that save landing.
          file.error = 'stale'
        }
      },
      saved: (d, path: string, text: string, version: string, replaces: string | undefined) => {
        const file = fileOf(d, path)
        if (file === undefined) return
        // `replaces` comes from the caller because a reread of this very write can reach `disk` first.
        if (replaces !== undefined) file.baseline = rebaseOwnEdit(file.baseline, replaces, text)
        const followed = replaces === undefined && file.draft === file.disk
        file.disk = text
        file.diskVersion = version
        file.version = version
        if (followed) file.draft = text
        file.saving = false
        file.error = undefined
      },
      draftReset: (d, path: string) => {
        const file = fileOf(d, path)
        if (file === undefined) return
        file.draft = file.disk
        file.version = file.diskVersion
        file.error = undefined
      },
      edited: (d, path: string, draft: string) => {
        const file = fileOf(d, path)
        if (file === undefined) return
        if (draft !== file.draft) {
          d.languageRevision = (d.languageRevision ?? 0) + 1
          file.editRevision = d.languageRevision
        }
        file.draft = draft
        // Typing the draft back to the disk text settles a conflict: nothing is left to overwrite.
        if (file.error === 'stale' && draft === file.disk) {
          file.version = file.diskVersion
          file.error = undefined
        }
      },
      languageEdited: (d, transaction) => {
        applyLanguageDrafts(d, transaction)
        writeTabs(d)
      },
      baselineFromDisk: (d, path: string) => {
        const file = fileOf(d, path)
        if (file !== undefined) file.baseline = file.disk
      },
      baselineSet: (d, path: string, baseline: string) => {
        const file = fileOf(d, path)
        if (file !== undefined) file.baseline = baseline
      },
      saving: (d, path: string, saving: OpenFile['saving'], error?: 'save' | 'stale') => {
        const file = fileOf(d, path)
        if (file === undefined) return
        file.saving = saving
        file.error = error
      },
      layout: (d, patch) => { Object.assign(d, patch); writeLayout(d) },
      selection: (d, paths: string[], anchor: string | undefined) => {
        d.selected = paths
        d.anchor = anchor
      },
      agentAdded: (d, id: string) => {
        if (!d.agents.includes(id)) d.agents.push(id)
        d.agent = id
      },
      agentActivated: (d, id: string | undefined) => { if (id === undefined || d.agents.includes(id)) d.agent = id },
      agentClosed: (d, id: string) => {
        d.agents = d.agents.filter(value => value !== id)
        if (d.agent === id) d.agent = d.agents[d.agents.length - 1]
      },
      terminalAdded: (d, key: string) => {
        if (!d.terminals.includes(key)) d.terminals.push(key)
        d.terminal = key
        d.terminalOpen = true
      },
      terminalActivated: (d, key: string) => { if (d.terminals.includes(key)) d.terminal = key },
      terminalClosed: (d, key: string) => {
        const index = d.terminals.indexOf(key)
        if (index < 0) return
        d.terminals.splice(index, 1)
        if (d.terminal === key) d.terminal = d.terminals[Math.min(index, d.terminals.length - 1)]
      },
    },
  })
}
