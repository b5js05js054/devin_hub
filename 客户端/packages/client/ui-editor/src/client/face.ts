/** The IDE's asynchronous half: directory listing, paged file reads, saves, and watch lifetimes. */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { BoundActions } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceSearchRequest, WorkspaceSearchResult } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { createIdeStore, OpenFile } from './store.ts'

/** Store write set as the face and components receive it. */
export type IdeActions = BoundActions<ReturnType<typeof createIdeStore>>

/** Business face injected into the workspace component. */
export interface IdeInjected {
  /** List a directory and keep it fresh: later changes under it relist it. */
  readonly loadDir: (path: string) => void
  /** Find filenames or literal content across the workspace, including directories not expanded in the tree. */
  readonly search: (request: WorkspaceSearchRequest, signal: AbortSignal) => Promise<WorkspaceSearchResult>
  /** Stop every directory watch, as when the workspace root changes or the page unmounts. */
  readonly closeDirs: () => void
  /** Resume watches for the current workspace's retained or restored files without replacing drafts. */
  readonly syncTabs: (files: readonly OpenFile[]) => void
  /** Open a tab; read and watch the file when it is not already open. */
  readonly openFile: (path: string, name: string) => void
  readonly closeFile: (path: string) => void
  /** Create an empty file or a directory at `path`; false when the Host refused. */
  readonly createEntry: (path: string, kind: 'file' | 'directory') => Promise<boolean>
  /** Move an entry to `newPath`; open tabs under it are closed. False when refused. */
  readonly renameEntry: (path: string, newPath: string) => Promise<boolean>
  /** Move an entry to the Host recycle bin; open tabs under it are closed. False when refused. */
  readonly trashEntry: (path: string) => Promise<boolean>
  /**
   * Write `text` to disk when the file is still at `version`; a file that moved on refuses the
   * write and reports a conflict. `replaces` is the disk text a save by the user replaces: what
   * the save changed joins the reviewed baseline. A review write (a rejected block) omits it and
   * leaves the baseline alone. Resolves true when the Host saved the text for the same open tab.
   */
  readonly write: (path: string, text: string, version: string, replaces?: string) => Promise<boolean>
  /** Read an open file from disk again, as after a failed read. */
  readonly reload: (path: string) => void
  /** Take the current disk text of each open file as its reviewed baseline. */
  readonly acceptPaths: (paths: readonly string[]) => void
  /** Make `text` the reviewed baseline of an open file, as after a restore. */
  readonly rebase: (path: string, text: string) => void
}

/**
 * Read a whole text file page by page.
 * @param remote - the Client Remote carrying `workspaceFiles`.
 * @param sessionId - Session owning the workspace.
 * @param path - absolute workspace path.
 * @returns the complete editor text (including its final newline) and version, or the failed read.
 */
export async function readText(remote: ClientRemote, sessionId: SessionId, path: string) {
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    const parts: string[] = []
    let offset = 1
    let version: string | undefined
    let changed = false
    while (!changed) {
      const page = await remote.workspaceFiles.read(sessionId, path, { offset, limit: PAGE_LINES }, new AbortController().signal)
      if (!page.ok) return page
      if (version !== undefined && page.value.version !== version) { changed = true; break }
      version = page.value.version
      if (page.value.lines > 0) parts.push(page.value.text)
      if (page.value.eof || page.value.lines === 0) {
        const text = parts.join('\n')
        const finalNewline = page.value.bytes !== undefined && page.value.bytes === new TextEncoder().encode(text).length + 1
        return { ok: true as const, value: { text: finalNewline ? `${text}\n` : text, version: page.value.version } }
      }
      offset += page.value.lines
    }
  }
  return { ok: false as const }
}

const PAGE_LINES = 2000
const READ_ATTEMPTS = 3
const DIR_REFRESH_MS = 150

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
}

function imageMediaType(name: string): string | undefined {
  return IMAGE_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]
}

interface Tracked {
  name: string
  /** Whether a read of this file has reached the store; until then a successful load is its first. */
  read: boolean
  watch: AbortController
  writing?: boolean
}

/**
 * Build the face bound to one Session.
 * @param remote - the Client Remote carrying `workspaceFiles`.
 * @param sessionId - Session owning the workspace.
 * @param actions - that Session's store write set.
 * @returns the injected face.
 */
export function ideFace(remote: ClientRemote, sessionId: SessionId, actions: IdeActions): IdeInjected {
  const listings = new Map<string, AbortController>()
  const tracked = new Map<string, Tracked>()
  const images = new Map<string, string>()

  const readAll = (path: string) => readText(remote, sessionId, path)
  const loadSeq = new Map<string, number>()
  const dirWatches = new Map<string, AbortController>()
  const dirTimers = new Map<string, ReturnType<typeof setTimeout>>()

  async function load(path: string): Promise<void> {
    const entry = tracked.get(path)
    if (entry === undefined) return
    const seq = (loadSeq.get(path) ?? 0) + 1
    loadSeq.set(path, seq)
    // A Host that cannot be reached fails the read like one that refused it.
    const result = await readAll(path).catch((error: unknown) => ({
      ok: false as const,
      error: { code: 'client/read-failed', message: error instanceof Error ? error.message : String(error) },
    }))
    if (loadSeq.get(path) !== seq) return
    if (tracked.get(path) !== entry) return
    if (!result.ok) { actions.fileFailed(path, 'error' in result ? result.error : undefined); return }
    const { text, version } = result.value
    if (entry.read) {
      actions.disk(path, text, version)
    } else {
      entry.read = true
      actions.fileRead({
        path, name: entry.name, status: 'ready', baseline: text, disk: text, draft: text, version, diskVersion: version, saving: false,
      })
    }
  }

  async function loadImage(path: string, name: string, mediaType: string): Promise<void> {
    const entry = tracked.get(path)
    if (entry === undefined) return
    const result = await remote.workspaceFiles.readBytes(sessionId, path, {}, new AbortController().signal)
    if (tracked.get(path) !== entry) return
    if (!result.ok) { actions.fileFailed(path, result.error); return }
    const url = URL.createObjectURL(new Blob([result.value.data], { type: mediaType }))
    images.set(path, url)
    actions.fileRead({
      path, name, status: 'ready', baseline: '', disk: '', draft: '', version: result.value.version, diskVersion: result.value.version,
      saving: false, image: url,
    })
  }

  function follow(path: string, lifetime: AbortSignal): void {
    const stream = remote.$stream<{ kind: 'ready' | 'change' }>({
      name: `file ${path}`,
      open: signal => remote.workspaceFiles.changes(sessionId, path, signal),
      ended: () => new Error(`File watch ended: ${path}`),
    })
    const stop = (): void => { void stream.dispose() }
    lifetime.addEventListener('abort', stop, { once: true })
    void (async () => {
      try {
        for await (const item of stream) {
          if (lifetime.aborted) break
          if (item.value.kind === 'ready') {
            item.accept()
            void load(path)
            continue
          }
          void load(path)
        }
      } finally {
        lifetime.removeEventListener('abort', stop)
        await stream.dispose()
      }
    })()
  }

  function watchDir(path: string): void {
    if (dirWatches.has(path)) return
    const lifetime = new AbortController()
    dirWatches.set(path, lifetime)
    const stream = remote.$stream<{ kind: 'ready' | 'change' }>({
      name: `directory ${path}`,
      open: signal => remote.workspaceFiles.changes(sessionId, path, signal),
      ended: () => new Error(`Directory watch ended: ${path}`),
    })
    const stop = (): void => { void stream.dispose() }
    lifetime.signal.addEventListener('abort', stop, { once: true })
    void (async () => {
      try {
        for await (const item of stream) {
          if (lifetime.signal.aborted) break
          if (item.value.kind === 'ready') { item.accept(); continue }
          clearTimeout(dirTimers.get(path))
          dirTimers.set(path, setTimeout(() => {
            dirTimers.delete(path)
            if (!lifetime.signal.aborted) face.loadDir(path)
          }, DIR_REFRESH_MS))
        }
      } finally {
        lifetime.signal.removeEventListener('abort', stop)
        await stream.dispose()
        if (dirWatches.get(path) === lifetime) dirWatches.delete(path)
      }
    })()
  }

  const parentOf = (path: string): string => path.replace(/[/\\][^/\\]*$/, '')
  const closeUnder = (path: string): void => {
    for (const open of [...tracked.keys()]) {
      if (open === path || open.startsWith(`${path}/`) || open.startsWith(`${path}\\`)) {
        stopTracking(open)
        actions.closed(open)
      }
    }
  }
  const mutate = async (touched: readonly string[], run: (signal: AbortSignal) => Promise<{ ok: boolean }>): Promise<boolean> => {
    try {
      const result = await run(new AbortController().signal)
      if (result.ok) for (const dir of new Set(touched.map(parentOf))) face.loadDir(dir)
      return result.ok
    } catch {
      // A Host that cannot be reached fails the gesture like one that refused it; the tree announces both.
      return false
    }
  }

  const stopTracking = (path: string): void => {
    const entry = tracked.get(path)
    if (entry?.writing) actions.saving(path, false, 'save')
    entry?.watch.abort()
    tracked.delete(path)
    const url = images.get(path)
    if (url !== undefined) URL.revokeObjectURL(url)
    images.delete(path)
  }
  const track = (path: string, name: string, read: boolean): void => {
    if (tracked.has(path)) return
    const watch = new AbortController()
    tracked.set(path, { name, read, watch })
    const mediaType = imageMediaType(name)
    if (mediaType !== undefined) { void loadImage(path, name, mediaType); return }
    void load(path)
    follow(path, watch.signal)
  }
  const face: IdeInjected = {
    search: async (request, signal) => {
      const result = await remote.workspaceFiles.search(sessionId, request, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    createEntry: (path, kind) => mutate([path], signal => remote.workspaceFiles.createEntry(sessionId, path, kind, signal)),
    renameEntry: async (path, newPath) => {
      const ok = await mutate([path, newPath], signal => remote.workspaceFiles.rename(sessionId, path, newPath, signal))
      if (ok) closeUnder(path)
      return ok
    },
    trashEntry: async (path) => {
      const ok = await mutate([path], signal => remote.workspaceFiles.trash(sessionId, path, signal))
      if (ok) closeUnder(path)
      return ok
    },
    loadDir: (path) => {
      listings.get(path)?.abort()
      const controller = new AbortController()
      listings.set(path, controller)
      actions.loading(path)
      watchDir(path)
      void remote.workspaceFiles.list(sessionId, path, controller.signal).then((result) => {
        if (controller.signal.aborted) return
        if (result.ok) actions.loaded(path, result.value.entries, result.value.truncated)
        else actions.failed(path, result.error)
      })
    },
    closeDirs: () => {
      for (const listing of listings.values()) listing.abort()
      listings.clear()
      for (const path of tracked.keys()) stopTracking(path)
      for (const watch of dirWatches.values()) watch.abort()
      dirWatches.clear()
      for (const timer of dirTimers.values()) clearTimeout(timer)
      dirTimers.clear()
    },
    openFile: (path, name) => {
      actions.opened(path, name)
      track(path, name, false)
    },
    syncTabs: (files) => {
      const paths = new Set(files.map(file => file.path))
      for (const path of tracked.keys()) if (!paths.has(path)) stopTracking(path)
      for (const file of files) track(file.path, file.name, file.status === 'ready')
    },
    closeFile: (path) => {
      stopTracking(path)
      actions.closed(path)
    },
    acceptPaths: (paths) => {
      for (const path of paths) if (tracked.has(path)) actions.baselineFromDisk(path)
    },
    rebase: (path, text) => { if (tracked.has(path)) actions.baselineSet(path, text) },
    write: async (path, text, version, replaces) => {
      const entry = tracked.get(path)
      if (entry === undefined) return false
      entry.writing = true
      actions.saving(path, replaces === undefined ? 'review' : 'draft')
      let result
      try {
        result = await remote.workspaceFiles.write(sessionId, path, text, version, new AbortController().signal)
      } catch {
        // A transport failure leaves the draft in the tab that started the save.
        entry.writing = false
        if (tracked.get(path) === entry) actions.saving(path, false, 'save')
        return false
      }
      entry.writing = false
      if (tracked.get(path) !== entry) return false
      if (!result.ok) {
        const stale = (result.error.code as string) === 'workspace-file/stale-version'
        actions.saving(path, false, stale ? 'stale' : 'save')
        if (stale) await load(path)
        return false
      }
      actions.saved(path, text, result.value.version, replaces)
      await load(path)
      return tracked.get(path) === entry
    },
    reload: (path) => { if (tracked.has(path)) void load(path) },
  }
  return face
}
