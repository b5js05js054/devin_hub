/** Main-process ownership and fixed isolation policy for Sidebar webview guests. */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentBrowserOutcome, AgentBrowserOutput, AgentBrowserRequest, AgentBrowserStatus, LocalDebugReply } from '@deepseek-ai/dsh-browser-use'
import { LocalTabDebugger } from '@deepseek-ai/dsh-browser-use'
import { AgentTabController } from './agent-tab-controller.ts'
import { app, ipcMain, session, type IpcMainInvokeEvent, type BrowserWindow, type Session, type WebContents } from 'electron'
import type { DesktopBrowserLeaseId, DesktopBrowserOpenRequest, DesktopBrowserRequestId, DesktopBrowserReservation } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

type SessionId = AgentBrowserRequest['sessionId']
type AgentOperation = { readonly abort: AbortController; readonly running: Promise<AgentBrowserOutput> }

interface GuestLease {
  readonly id: DesktopBrowserLeaseId
  readonly owner: WebContents
  readonly partition: string
  attached: boolean
  guest?: WebContents
  debug?: LocalTabDebugger
  releaseInput?: () => void
  agent?: { readonly sessionId: SessionId; state: 'active' | 'stopped'; generation: number; readonly operations: Map<DesktopBrowserRequestId, AgentOperation> }
  agentController?: AgentTabController
  readonly agentOutputDirectory: string
  releasing?: Promise<void>
}

/** Owns workspace storage partitions independently from individual tab guests. */
export class DesktopBrowserGuests {
  private readonly partitions = new Map<string, string>()
  private readonly leases = new Map<DesktopBrowserLeaseId, GuestLease>()
  private readonly sessionLeases = new Map<SessionId, DesktopBrowserLeaseId>()
  private readonly operationOwners = new WeakMap<WebContents, Map<DesktopBrowserRequestId, AgentOperation>>()

  /** @param hostUrl - current authenticated DSH Host, which guests cannot request. */
  constructor(private readonly hostUrl: () => string | undefined) {}

  /**
   * Reserve one guest in a workspace's process-lifetime partition.
   * @param owner - authenticated primary application WebContents.
   * @param workspace - workspace identity received over IPC.
   * @returns opaque lease and the partition approved for it.
   */
  acquire(owner: WebContents, workspace: unknown): DesktopBrowserReservation {
    if (typeof workspace !== 'string' || workspace.length === 0 || workspace.length > 4096) {
      throw new Error('desktop browser: a workspace storage identity is required')
    }
    let partition = this.partitions.get(workspace)
    if (partition === undefined) {
      partition = `dsh-sidebar-browser-${randomUUID()}`
      this.configureSession(session.fromPartition(partition))
      this.partitions.set(workspace, partition)
    }
    const lease = randomUUID() as DesktopBrowserLeaseId
    this.leases.set(lease, { id: lease, owner, partition, attached: false, agentOutputDirectory: join(app.getPath('temp'), 'dsh-browser-agent-' + lease) })
    return { lease, partition }
  }

  /**
   * Release only a lease issued to this application window; workspace storage survives.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   */
  async release(owner: WebContents, id: unknown): Promise<void> {
    if (typeof id !== 'string') throw new Error('desktop browser: invalid guest lease')
    const key = id as DesktopBrowserLeaseId
    const lease = this.leases.get(key)
    if (lease === undefined) return
    if (lease.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
    lease.releasing ??= this.releaseLease(lease)
    await lease.releasing
    this.leases.delete(key)
  }

  private async releaseLease(lease: GuestLease): Promise<void> {
    await this.stopLease(lease)
    lease.debug?.dispose()
    lease.releaseInput?.()
    const guest = lease.guest
    if (guest !== undefined && !guest.isDestroyed()) {
      const destroyed = new Promise<void>((resolve) => { guest.once('destroyed', resolve) })
      guest.close({ waitForBeforeUnload: false })
      await destroyed
    }
  }

  /** @param owner - authenticated primary window. @param id - guest lease. @param request - explicit development operation. @returns current guest evidence or a refusal. */
  async debug(owner: WebContents, id: unknown, request: unknown): Promise<LocalDebugReply> {
    const lease = typeof id === 'string' ? this.leases.get(id as DesktopBrowserLeaseId) : undefined
    if (!lease || lease.owner !== owner || !lease.debug) return { ok: false, reason: 'expired' }
    if (lease.agent?.state === 'active') return { ok: false, reason: 'busy' }
    return lease.debug.run(request)
  }

  /** Authorize a Session after a top-frame user gesture. */
  async authorize(owner: WebContents, id: unknown, sessionId: SessionId): Promise<AgentBrowserStatus> {
    const lease = this.leaseFor(owner, id)
    const priorKey = this.sessionLeases.get(sessionId)
    if (priorKey !== undefined && priorKey !== id) {
      const prior = this.leases.get(priorKey)?.agent
      if (prior?.sessionId === sessionId && prior.state === 'active') throw new Error('desktop browser: Agent Session already controls another guest')
    }
    if (lease.releasing !== undefined || lease.guest === undefined || lease.guest.isDestroyed() || lease.agentController === undefined) throw new Error('desktop browser: guest is unavailable')
    if (lease.agentController.busy || (lease.agent?.operations.size ?? 0) > 0) throw new Error('desktop browser: LocalDebug or Agent debugger is busy')
    if (lease.agent?.state === 'active' && lease.agent.sessionId !== sessionId) throw new Error('desktop browser: another Session controls this guest')
    lease.agent = { sessionId, state: 'active', generation: (lease.agent?.generation ?? 0) + 1, operations: new Map() }
    this.sessionLeases.set(sessionId, id as DesktopBrowserLeaseId)
    this.publishAgentStatus(owner, id as DesktopBrowserLeaseId, lease.agent)
    return this.statusOf(lease)
  }

  /** Stop an authorized Agent and await all work owned by its generation. */
  async stop(owner: WebContents, id: unknown): Promise<AgentBrowserStatus> {
    const lease = this.leaseFor(owner, id)
    await this.stopLease(lease)
    return this.statusOf(lease)
  }

  /** Execute one Session-scoped Agent batch; stopped bindings never fall back. */
  async runAgent(owner: WebContents, sessionId: SessionId, requestId: DesktopBrowserRequestId, commands: readonly (readonly string[])[]): Promise<AgentBrowserOutcome> {
    if (!/^[0-9a-f-]{36}$/iu.test(requestId)) throw new Error('desktop browser: invalid Agent request id')
    const key = this.sessionLeases.get(sessionId)
    if (key === undefined) return { kind: 'unbound' }
    const lease = this.leases.get(key)
    if (lease === undefined || lease.owner !== owner || lease.agent?.sessionId !== sessionId || lease.agent.state !== 'active' || lease.agentController === undefined) {
      return { kind: 'handled', output: { results: [{ command: [...(commands[0] ?? [])], success: false, error: 'Agent control is stopped; ask the user to Allow this page again.' }], skipped: Math.max(0, commands.length - 1), files: [] } }
    }
    const agent = lease.agent
    const generation = agent.generation
    const abort = new AbortController()
    const byId = this.operationOwners.get(owner) ?? new Map()
    this.operationOwners.set(owner, byId)
    if (byId.has(requestId)) throw new Error('desktop browser: duplicate Agent request id')
    const run = lease.agentController.run(commands, abort.signal).catch((error: unknown): AgentBrowserOutput => ({
      results: [{ command: [...(commands[0] ?? [])], success: false, error: error instanceof Error ? error.message : 'The browser command failed.' }],
      skipped: Math.max(0, commands.length - 1), files: [],
    }))
    const operation: AgentOperation = { abort, running: run }
    const running = run.then((output): AgentBrowserOutcome => {
      if (agent.generation !== generation || agent.state !== 'active' || abort.signal.aborted) return { kind: 'handled', output: { results: [{ command: [...(commands[0] ?? [])], success: false, error: 'Agent control stopped before this command completed.' }], skipped: Math.max(0, commands.length - 1), files: [] } }
      return { kind: 'handled', output }
    })
    agent.operations.set(requestId, operation)
    byId.set(requestId, operation)
    try { return await running }
    finally {
      agent.operations.delete(requestId)
      byId.delete(requestId)
      if (byId.size === 0) this.operationOwners.delete(owner)
    }
  }

  /** Abort one owner-window operation and wait until its page commands settle. */
  async cancelAgent(owner: WebContents, requestId: unknown): Promise<void> {
    if (typeof requestId !== 'string') throw new Error('desktop browser: invalid Agent request id')
    const operation = this.operationOwners.get(owner)?.get(requestId as DesktopBrowserRequestId)
    if (operation === undefined) return
    operation.abort.abort(new Error('Agent browser request cancelled'))
    await operation.running
  }

  /** Read the current grant state for one guest owned by the caller. */
  agentStatus(owner: WebContents, id: unknown): AgentBrowserStatus | undefined {
    const lease = this.leaseFor(owner, id)
    return lease.agent === undefined ? undefined : this.statusOf(lease)
  }

  /** @param assertSender - primary application window and top-frame authorization check. */
  private leaseFor(owner: WebContents, id: unknown): GuestLease {
    const lease = typeof id === 'string' ? this.leases.get(id as DesktopBrowserLeaseId) : undefined
    if (lease === undefined || lease.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
    return lease
  }

  private async stopLease(lease: GuestLease): Promise<void> {
    const agent = lease.agent
    if (agent === undefined) return
    agent.state = 'stopped'
    agent.generation += 1
    for (const operation of agent.operations.values()) operation.abort.abort(new Error('Agent control stopped by user'))
    this.publishAgentStatus(lease.owner, lease.id, agent)
    await Promise.all([...agent.operations.values()].map(operation => operation.running))
    agent.operations.clear()
  }

  private statusOf(lease: GuestLease): AgentBrowserStatus {
    if (lease.agent === undefined) throw new Error('desktop browser: guest has no Agent binding')
    return { lease: lease.id, sessionId: lease.agent.sessionId, state: lease.agent.state }
  }

  private publishAgentStatus(owner: WebContents, lease: DesktopBrowserLeaseId, agent: NonNullable<GuestLease['agent']>): void {
    if (!owner.isDestroyed()) owner.send(DESKTOP_IPC.browserAgentStatus, { lease, sessionId: agent.sessionId, state: agent.state } satisfies AgentBrowserStatus)
  }

  bindDebugIpc(assertSender: (event: IpcMainInvokeEvent) => void): void {
    ipcMain.handle(DESKTOP_IPC.browserAgentAuthorize, (event, lease: unknown, sessionId: unknown) => { assertSender(event); return this.authorize(event.sender, lease, sessionId as SessionId) })
    ipcMain.handle(DESKTOP_IPC.browserAgentStop, (event, lease: unknown) => { assertSender(event); return this.stop(event.sender, lease) })
    ipcMain.handle(DESKTOP_IPC.browserAgentStatus, (event, lease: unknown) => { assertSender(event); return this.agentStatus(event.sender, lease) })
    ipcMain.handle(DESKTOP_IPC.browserAgentCancel, (event, requestId: unknown) => { assertSender(event); return this.cancelAgent(event.sender, requestId) })
    ipcMain.handle(DESKTOP_IPC.browserAgentRun, (event, sessionId: unknown, requestId: unknown, commands: unknown) => {
      assertSender(event)
      if (typeof sessionId !== 'string' || typeof requestId !== 'string' || !Array.isArray(commands) || !commands.every(row => Array.isArray(row) && row.every(part => typeof part === 'string'))) throw new Error('desktop browser: invalid Agent request')
      return this.runAgent(event.sender, sessionId as SessionId, requestId as DesktopBrowserRequestId, commands as string[][])
    })
    ipcMain.handle(DESKTOP_IPC.browserDebug, (event, lease: unknown, request: unknown) => {
      assertSender(event)
      return this.debug(event.sender, lease, request)
    })
  }

  /**
   * Install attachment checks before the application document can create a webview.
   * @param window - primary application window.
   * @param attachInput - attaches native input after guest ownership is verified and returns its disposer.
   */
  bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void): void {
    const owner = window.webContents
    owner.on('will-attach-webview', (event, preferences, params) => {
      const id = typeof params.src === 'string' && params.src.startsWith('about:blank#')
        ? params.src.slice('about:blank#'.length) : ''
      const lease = this.leases.get(id as DesktopBrowserLeaseId)
      if (lease === undefined || lease.owner !== owner || lease.attached || params.partition !== lease.partition) {
        event.preventDefault()
        return
      }
      lease.attached = true
      // Keep Electron's allowpopups dispatch flag; the guest handler still denies native windows.
      for (const key of Object.keys(preferences)) {
        if (key !== 'disablePopups') Reflect.deleteProperty(preferences, key)
      }
      Object.assign(preferences, {
        partition: lease.partition,
        nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
        contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
        webviewTag: false, plugins: false, navigateOnDragDrop: false, disableDialogs: true,
        devTools: !app.isPackaged,
      })
      params.httpreferrer = ''
    })
    owner.on('did-attach-webview', (_event, guest) => {
      let attachedLease: DesktopBrowserLeaseId | undefined
      // The first document is an inert about:blank carrying the approved lease.
      // Bind on the main-process event before the renderer can navigate the ready guest.
      guest.once('dom-ready', () => {
        const url = guest.getURL()
        const id = (url.startsWith('about:blank#') ? url.slice('about:blank#'.length) : '') as DesktopBrowserLeaseId
        const lease = this.leases.get(id)
        if (lease === undefined || lease.owner !== owner || lease.guest !== undefined) {
          guest.close({ waitForBeforeUnload: false })
          return
        }
        lease.guest = guest
        lease.debug = new LocalTabDebugger(guest, value => this.allowedNavigation(value))
        lease.agentController = new AgentTabController(guest, lease.agentOutputDirectory, value => this.allowedNavigation(value))
        attachedLease = id
        lease.releaseInput = attachInput(guest, id)
        const revoke = (): void => { void this.stopLease(lease).catch((error: unknown) => { console.error('Desktop browser stop failed', error) }) }
        guest.on('before-input-event', revoke)
        guest.on('before-mouse-event', (_event, mouse) => { if (mouse.type !== 'mouseMove' && mouse.type !== 'mouseEnter' && mouse.type !== 'mouseLeave') revoke() })
        guest.once('destroyed', () => { revoke(); lease.debug?.dispose(); lease.releaseInput?.() })
      })
      guest.setWindowOpenHandler(({ url, postBody }) => {
        const lease = attachedLease === undefined ? undefined : this.leases.get(attachedLease)
        if (attachedLease !== undefined && lease?.guest === guest && lease.owner === owner && !owner.isDestroyed()
          && postBody === undefined && this.allowedNavigation(url)) {
          const request: DesktopBrowserOpenRequest = { lease: attachedLease, url: new URL(url).href }
          owner.send(DESKTOP_IPC.browserOpenRequested, request)
        }
        return { action: 'deny' }
      })
      guest.on('will-frame-navigate', (event) => {
        if (!event.isMainFrame) return
        if (!this.allowedNavigation(event.url)) event.preventDefault()
        const lease = attachedLease === undefined ? undefined : this.leases.get(attachedLease)
        if (lease?.agent?.state === 'active' && lease.agent.operations.size === 0) {
          void this.stopLease(lease).catch((error: unknown) => { console.error('Desktop browser stop failed', error) })
        }
      })
      guest.on('will-redirect', (event, url, _inPlace, mainFrame) => {
        if (mainFrame && !this.allowedNavigation(url)) event.preventDefault()
      })
      guest.on('will-attach-webview', (event) => { event.preventDefault() })
      guest.on('login', (event, _details, _authInfo, callback) => { event.preventDefault(); callback() })
    })
    const releaseAll = (): void => {
      for (const [id, lease] of this.leases) {
        if (lease.owner === owner) void this.release(owner, id).catch((error: unknown) => { console.error(error) })
      }
    }
    owner.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) releaseAll()
    })
    owner.on('render-process-gone', releaseAll)
    owner.once('destroyed', releaseAll)
  }

  private configureSession(browserSession: Session): void {
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setDevicePermissionHandler(() => false)
    browserSession.setDisplayMediaRequestHandler((_request, callback) => { callback({}) })
    browserSession.on('will-download', (event) => { event.preventDefault() })
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url)
      const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      callback({ cancel: network
        ? url.username !== '' || url.password !== '' || this.isApplicationHost(url)
        : !['about:', 'data:', 'blob:'].includes(url.protocol) })
    })
  }

  private allowedNavigation(value: string): boolean {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === ''
      && !this.isApplicationHost(url)
  }

  private isApplicationHost(url: URL): boolean {
    const value = this.hostUrl()
    if (value === undefined) return false
    const host = new URL(value)
    return url.port === host.port
      && (url.hostname === host.hostname || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  }
}
