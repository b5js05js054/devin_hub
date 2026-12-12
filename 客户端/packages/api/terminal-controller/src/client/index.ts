/** Client terminal model service; views are keyed independently from Host terminal identities. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { TerminalView, type TerminalRemote } from './model.ts'
import { createSnapshotStore, notifySubscribers, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { TerminalShell, WebTerminalId, WebTerminalInfo } from '../types.ts'
import { preferredShell, rememberShell } from './shell-preference.ts'
import { TerminalCloseRequests, type TerminalCloseRequest } from './close-requests.ts'
import { TerminalWindowHold } from './retention.ts'
import { TerminalBindings } from './bindings.ts'
import { TerminalInventory, type TerminalRosterState } from './inventory.ts'
import { TerminalRoster } from './roster.ts'

export type { TerminalRosterState } from './inventory.ts'

/** A Session's stable, reference-counted metadata observation. */
export interface TerminalRosterHandle {
  readonly state: ObservableSnapshot<TerminalRosterState>
  /** Restart observation after a failure; no effect without a renderer subscriber. */
  retry(): void
}

export type { TerminalView, TerminalViewState, TerminalViewIssue, TerminalRenderFrame, TerminalRemote } from './model.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** React-free browser terminal views and explicit process cleanup. */
    webTerminals: ClientTerminals
  }
}

/** Host-discovered shell menu with the browser's remembered available choice. */
export interface TerminalLaunchShells {
  readonly shells: readonly TerminalShell[]
  readonly selectedShell: string | undefined
}

/** A failed background close that can be retried without restoring its tab. */
export interface TerminalCloseFailure {
  readonly id: WebTerminalId
  readonly title: string
  readonly message: string
}

/** Session and occurrence lookup, independent tab and terminal identities and background cleanup. */
export class ClientTerminals extends Service {
  /** Failed cleanup tasks; successful and in-progress closes have no visible notification. */
  readonly closeFailures: SnapshotStore<readonly TerminalCloseFailure[]> = createSnapshotStore<readonly TerminalCloseFailure[]>([])
  private readonly requests = new TerminalCloseRequests()
  private readonly closing = new Map<WebTerminalId, Promise<void>>()
  private readonly closed = new Set<WebTerminalId>(this.requests.pending().map(request => request.id))
  private disposed = false
  private readonly views = new Map<SessionId, Map<string, TerminalView>>()
  private readonly inventories = new Map<SessionId, TerminalInventory>()
  private readonly rosters = new Map<SessionId, TerminalRoster>()
  private readonly rosterListeners = new Set<(sessionId: SessionId) => void>()
  private readonly bindings = new TerminalBindings()
  private readonly holds = new Map<SessionId, Map<WebTerminalId, TerminalWindowHold>>()
  private readonly releasing = new Set<Promise<void>>()
  private readonly tabOwners = new Map<string, readonly { sessionId: SessionId; tabId: string; contentId: string }[]>()

  /**
   * @param ctx - Client root Context with Gateway and terminal Remote namespace.
   * @param remote - generated terminal namespace.
   */
  constructor(ctx: Context, private readonly remote: TerminalRemote) {
    super(ctx, 'webTerminals')
    const connection = ctx.get('connection') as ConnectionHandle
    let connected = connection.generation.getSnapshot() !== undefined
    ctx.on('connection/reset', () => {
      if (!connected) { connected = true; return }
      for (const [sessionId, inventory] of this.inventories) {
        if (this.rosters.get(sessionId)?.observing) continue
        void inventory.reset()?.catch((error: unknown) => {
          if (!this.disposed) {
            this.ctx.logger.warn('Terminal list refresh failed; retry terminal recovery', { sessionId, error })
          }
        })
      }
    })
    ctx.effect(() => async () => {
      this.disposed = true
      const observing = [...this.rosters.values()].map(roster => roster.dispose())
      this.rosters.clear()
      this.rosterListeners.clear()
      const listing = [...this.inventories.values()].map(inventory => inventory.dispose())
      this.inventories.clear()
      const detaching = [...this.views.values()].flatMap(views => [...views.values()].map(view => view.dispose()))
      this.views.clear()
      this.bindings.clear()
      const holds = [...this.holds.values()].flatMap(holds => [...holds.values()].map(hold => hold.dispose()))
      this.holds.clear()
      await Promise.all([...observing, ...listing, ...detaching, ...holds, ...this.releasing, ...this.closing.values()])
    }, 'terminal-controller.client.views')
    for (const request of this.requests.pending()) this.cleanup(request)
  }

  /**
   * Return the stable model for one sidebar occurrence.
   * @param sessionId - owning Session.
   * @param key - sidebar occurrence key.
   * @param contentId - globally unique content identity; layout-local tab ids are not persistence keys.
   * @param terminalId - existing Host identity when restoring a listed terminal; otherwise reuse the saved content identity.
   * @param shellPath - explicit shell for a new terminal; restored terminals retain their own shell.
   * @returns its observable state and terminal commands.
   */
  view(sessionId: SessionId, key: string, contentId: string, terminalId?: WebTerminalId, shellPath?: string): TerminalView {
    let views = this.views.get(sessionId)
    if (views === undefined) { views = new Map(); this.views.set(sessionId, views) }
    let view = views.get(key)
    if (view === undefined) {
      const saved = terminalId ?? this.bindings.get(sessionId, contentId)
      const id = saved ?? randomUUID() as WebTerminalId
      this.bindings.set(sessionId, contentId, id)
      view = new TerminalView(sessionId, this.remote, this.ctx.remote, this.inventory(sessionId), id, saved === undefined, shellPath,
        signal => this.hold(sessionId, id).ready(signal))
      views.set(key, view)
      this.reconcileHolds()
      void view.refresh()
    }
    return view
  }

  private inventory(sessionId: SessionId): TerminalInventory {
    let inventory = this.inventories.get(sessionId)
    if (inventory === undefined) {
      inventory = new TerminalInventory(() => this.remote.list(sessionId))
      this.inventories.set(sessionId, inventory)
    }
    return inventory
  }

  /**
   * Return one stable metadata source; only its subscribers open a Host watch.
   * @param sessionId - displayed Session, without resolving an Agent.
   * @returns reference-counted roster observation and retry command.
   */
  roster(sessionId: SessionId): TerminalRosterHandle {
    let roster = this.rosters.get(sessionId)
    if (roster === undefined) {
      roster = new TerminalRoster(sessionId, this.inventory(sessionId), this.ctx.remote, this.remote, () => {
        notifySubscribers(this.rosterListeners, '[terminal roster]', sessionId)
      })
      this.rosters.set(sessionId, roster)
    }
    return roster
  }

  /**
   * Register layout reconciliation after complete Host metadata commits.
   * @param listener - receives only the Session whose roster committed.
   * @returns disposer removing this consumer; registration also reconciles already-live observations.
   */
  onRosterCommit(listener: (sessionId: SessionId) => void): () => void {
    this.rosterListeners.add(listener)
    for (const [sessionId, roster] of this.rosters) {
      if (roster.observing && roster.state.getSnapshot().phase === 'live') notifySubscribers([listener], '[terminal roster]', sessionId)
    }
    return () => { this.rosterListeners.delete(listener) }
  }

  /**
   * Save a restored or newly opened tab's Host identity before its body mounts.
   * @param sessionId - tab's Session.
   * @param contentId - globally unique content identity.
   * @param id - committed terminal identity.
   */
  bind(sessionId: SessionId, contentId: string, id: WebTerminalId): void {
    if (this.bindings.get(sessionId, contentId) === id) return
    this.bindings.set(sessionId, contentId, id)
    this.reconcileHolds()
  }

  /**
   * Read a tab's saved terminal without constructing a view or allocating a process.
   * @param sessionId - tab's Session.
   * @param contentId - globally unique content identity.
   * @returns saved identity, or undefined for an unbound new tab.
   */
  boundTerminal(sessionId: SessionId, contentId: string): WebTerminalId | undefined {
    return this.bindings.get(sessionId, contentId)
  }

  /**
   * Check open layout ownership and close intents without requiring a mounted body.
   * @param sessionId - Session whose occurrences may represent the terminal.
   * @param id - committed terminal identity.
   * @returns whether opening another automatic tab would duplicate an occurrence or reverse a close.
   */
  isRepresented(sessionId: SessionId, id: WebTerminalId): boolean {
    return this.closed.has(id) || this.requests.pending().some(request => request.sessionId === sessionId && request.id === id)
      || [...this.tabOwners.values()].some(tabs =>
        tabs.some(tab => tab.sessionId === sessionId && this.bindings.get(sessionId, tab.contentId) === id))
      || [...(this.views.get(sessionId)?.values() ?? [])].some(view => view.id === id)
  }

  /**
   * Discover available launch choices on demand without allocating a PTY.
   * @param sessionId - target Session.
   * @param signal - the menu request lifetime.
   * @returns installed shells and the currently usable browser preference.
   */
  async launchShells(sessionId: SessionId, signal: AbortSignal): Promise<TerminalLaunchShells> {
    const result = await this.remote.shells(sessionId, signal)
    if (!result.ok) throw new Error(result.error.message)
    const previous = preferredShell()
    return { shells: result.value, selectedShell: result.value.find(shell => shell.path === previous)?.path ?? result.value[0]?.path }
  }

  /**
   * Remember the guide selection before allocating its terminal tab.
   * @param path - shell selected from Host discovery.
   */
  selectShell(path: string): void { rememberShell(path) }

  /**
   * Save a close intent and release the tab immediately; cleanup outlives DOM unmount and reload.
   * @param sessionId - owning Session.
   * @param key - sidebar occurrence key, including an inactive restored tab.
   * @param contentId - globally unique content identity whose binding is removed.
   * @param terminalId - restored identity if the tab has no model yet.
   */
  close(sessionId: SessionId, key: string, contentId: string, terminalId?: WebTerminalId): void {
    const views = this.views.get(sessionId)
    const view = views?.get(key)
    const id = view?.id ?? terminalId ?? this.bindings.get(sessionId, contentId)
    if (id === undefined) return
    const request: TerminalCloseRequest = { sessionId, id, title: view?.state.getSnapshot().title ?? key }
    this.closed.add(id)
    this.requests.save(request)
    this.bindings.delete(sessionId, contentId)
    views?.delete(key)
    if (views?.size === 0) this.views.delete(sessionId)
    this.cleanup(request, view)
    this.reconcileHolds()
  }

  /**
   * Reconcile this window's open terminal occurrences, including dormant saved Sessions.
   * @param tabs - terminal-kind membership supplied by one layout owner.
   * @param owner - the surface that holds these terminals; each owner replaces only its own membership.
   */
  retainTabs(tabs: readonly { sessionId: SessionId; tabId: string; contentId: string }[], owner: string = 'sidebar'): void {
    if (tabs.length === 0) this.tabOwners.delete(owner)
    else this.tabOwners.set(owner, tabs)
    this.reconcileHolds()
  }

  private hold(sessionId: SessionId, id: WebTerminalId): TerminalWindowHold {
    let holds = this.holds.get(sessionId)
    if (holds === undefined) { holds = new Map(); this.holds.set(sessionId, holds) }
    let hold = holds.get(id)
    if (hold === undefined || hold.failed) {
      if (hold !== undefined) this.release(hold)
      hold = new TerminalWindowHold(this.ctx.remote, this.remote, sessionId, id)
      holds.set(id, hold)
    }
    return hold
  }

  private reconcileHolds(): void {
    if (this.disposed) return
    const wanted = new Map<SessionId, Set<WebTerminalId>>()
    for (const tab of [...this.tabOwners.values()].flat()) {
      const id = this.bindings.get(tab.sessionId, tab.contentId)
      if (id === undefined || this.closed.has(id)) continue
      let ids = wanted.get(tab.sessionId)
      if (ids === undefined) { ids = new Set(); wanted.set(tab.sessionId, ids) }
      ids.add(id)
      const view = this.views.get(tab.sessionId)?.get(tab.tabId)
      if (view === undefined || view.state.getSnapshot().info !== undefined) {
        if (!this.holds.get(tab.sessionId)?.has(id)) this.hold(tab.sessionId, id)
      }
    }
    for (const [sessionId, holds] of this.holds) {
      for (const [id, hold] of holds) {
        if (!wanted.get(sessionId)?.has(id)) { holds.delete(id); this.release(hold) }
      }
      if (holds.size === 0) this.holds.delete(sessionId)
    }
  }

  private release(hold: TerminalWindowHold): void {
    const releasing = hold.dispose().finally(() => { this.releasing.delete(releasing) })
    this.releasing.add(releasing)
    void releasing.catch((error: unknown) => { this.ctx.logger.warn('Terminal hold release failed', error) })
  }

  /**
   * Read shared Session discovery without a live view or unfinished close.
   * @param sessionId - Session being displayed.
   * @param refresh - explicitly replace settled discovery, including a previous failure.
   * @returns terminals available for opening as recovered tabs.
   */
  async recover(sessionId: SessionId, refresh: boolean = false): Promise<WebTerminalInfo[]> {
    const available = await this.inventory(sessionId).read(refresh)
    const held = new Set([...(this.views.get(sessionId)?.values() ?? [])].map(view => view.id))
    const closing = new Set(this.requests.pending().map(request => request.id))
    return [...available.values()].filter(info => !held.has(info.id) && !closing.has(info.id) && !this.closed.has(info.id))
  }

  /**
   * Retry a saved close request without reopening its tab.
   * @param id - failed terminal identity.
   */
  retryClose(id: WebTerminalId): void {
    const record = this.requests.pending().find(item => item.id === id)
    if (record !== undefined) this.cleanup(record)
  }

  private cleanup(record: TerminalCloseRequest, view?: TerminalView): void {
    if (this.closing.has(record.id) || this.disposed) return
    this.closeFailures.set(this.closeFailures.getSnapshot().filter(failure => failure.id !== record.id))
    const pending = (async () => {
      if (view !== undefined) await view.close()
      else {
        const result = await this.remote.close(record.sessionId, record.id)
        if (!result.ok) throw result.error
      }
      this.inventories.get(record.sessionId)?.remove(record.id)
      this.requests.remove(record.id)
    })().catch((error: unknown) => {
      if (remoteErrorOf(error)?.code === 'session/not-found') {
        this.requests.remove(record.id)
        return
      }
      if (!this.disposed) this.closeFailures.set([...this.closeFailures.getSnapshot(), {
        id: record.id, title: record.title,
        message: error instanceof Error ? error.message : String(error),
      }])
    }).then(async () => {
      await view?.dispose()
      this.closing.delete(record.id)
    })
    this.closing.set(record.id, pending)
  }
}

/** Required Client transport and terminal namespace. */
export const inject = ['remote', 'remote.terminal', 'connection']

/**
 * Install the Client terminal models.
 * @param ctx - Client root Context.
 */
export function apply(ctx: Context): void {
  new ClientTerminals(ctx, ctx.remote.terminal)
}
