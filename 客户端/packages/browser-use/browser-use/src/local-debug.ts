/** Document-scoped Chromium development evidence for an explicitly selected Electron guest. */
import { randomUUID } from 'node:crypto'
import { LocalSources } from './local-sources.ts'
import type { DebugEvent, DebugGrant, LocalDebugCard, LocalDebugReply } from './local-debug-types.ts'

type Message = (event: object, method: string, data: unknown, session?: string) => void
interface Guest {
  getURL(): string
  isDestroyed(): boolean
  isLoadingMainFrame(): boolean
  capturePage?(rect: { x: number; y: number; width: number; height: number }): Promise<{ toJPEG(quality: number): Buffer }>
  on(name: 'did-start-navigation', listener: (event: { isMainFrame: boolean }) => void): unknown
  off(name: 'did-start-navigation', listener: (event: { isMainFrame: boolean }) => void): unknown
  debugger: {
    attach(version: string): void
    detach(): void
    isAttached(): boolean
    on(name: 'message', listener: Message): unknown
    off(name: 'message', listener: Message): unknown
    on(name: 'detach', listener: () => void): unknown
    off(name: 'detach', listener: () => void): unknown
    sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown>
  }
}

type Row = DebugEvent extends infer R ? R extends DebugEvent ? Omit<R, 'seq'> : never : never
const expired = { ok: false, reason: 'expired' } as const
const unavailable = { ok: false, reason: 'unavailable' } as const
const invalid = { ok: false, reason: 'invalid' } as const
const levels = new Set(['log', 'debug', 'info', 'error', 'warning', 'trace', 'assert', 'table'])
const errors = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError'])
const resources = new Set(['Document', 'Stylesheet', 'Image', 'Media', 'Font', 'Script', 'XHR', 'Fetch', 'WebSocket', 'Manifest'])

function object(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null ? input as Record<string, unknown> : {}
}
function classified(input: unknown, options: ReadonlySet<string>, fallback: string): string {
  return typeof input === 'string' && options.has(input) ? input : fallback
}
function integer(input: unknown, max: number): number {
  return typeof input === 'number' && Number.isSafeInteger(input) && input >= 0 && input <= max ? input : 0
}
function localOrigin(value: string): string | undefined {
  const url = value.length <= 16_384 ? URL.parse(value) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? url.origin : undefined
}

class Attachment {
  readonly card: LocalDebugCard
  busy = true
  owned = false
  frame = ''
  context = 0
  readonly sources = new LocalSources()
  readonly pendingRequests = new Map<string, Pick<Extract<DebugEvent, { kind: 'network' }>, 'site' | 'resource'>>()
  breakpointId?: string
  pauseRequested = false
  private sequence = 0
  constructor(readonly url: string, origin: string) {
    this.card = { grant: randomUUID() as DebugGrant, origin, events: [], scripts: this.sources.scripts, paused: null, breakpoint: null,
      capabilities: { console: false, errors: false, network: false, screenshot: false, performance: false, sourceMap: false, breakpoints: false, pause: false } }
  }
  add(row: Row): void {
    const events = this.card.events
    if (events.length >= 64) events.shift()
    events.push({ ...row, seq: ++this.sequence })
  }
}

/** Owns a single revocable debugger attachment to an already leased guest. */
export class LocalTabDebugger {
  private active?: Attachment
  private disposed = false
  constructor(private readonly guest: Guest, private readonly allowed: (url: string) => boolean) {
    guest.on('did-start-navigation', this.navigated)
  }

  /** Execute a fixed user operation on this guest. @param input - untrusted IPC payload. @returns bounded evidence or a classified refusal. */
  async run(input: unknown): Promise<LocalDebugReply> {
    if (this.disposed || this.guest.isDestroyed()) return expired
    const request = object(input)
    if (request.action === 'attach') {
      if (request.ownProject !== true || typeof request.expectedUrl !== 'string') return invalid
      const url = this.guest.getURL()
      if (url !== request.expectedUrl || this.guest.isLoadingMainFrame()) return expired
      const origin = localOrigin(url)
      if (!origin || !this.allowed(url)) return { ok: false, reason: 'local-only' }
      if (this.active || this.guest.debugger.isAttached()) return { ok: false, reason: 'busy' }
      return this.attach(url, origin)
    }
    const a = this.active
    if (!a || request.grant !== a.card.grant || !this.current(a)) return expired
    if (request.action === 'detach') { this.end(); return { ok: true, card: null } }
    if (a.busy) return { ok: false, reason: 'busy' }
    if (request.action === 'read') return this.reply(a)
    if (request.action !== 'screenshot') return this.control(a, request)
    if (!a.card.capabilities.screenshot) return unavailable
    a.busy = true
    try {
      const afterEvent = a.card.events.at(-1)?.seq ?? 0
      const metrics = object(await this.send(a, 'Page.getLayoutMetrics'))
      const view = object(metrics.cssVisualViewport)
      const width = Math.min(Number(view.clientWidth), 640)
      const height = Math.min(Number(view.clientHeight), 400)
      if (!(width > 0 && height > 0)) return unavailable
      const clip = { x: Number(view.pageX), y: Number(view.pageY), width, height, scale: 1 }
      let data: unknown
      if (this.guest.capturePage) {
        const image = await this.bounded(a, this.guest.capturePage({ x: 0, y: 0, width: Math.floor(width), height: Math.floor(height) }))
        const jpeg = image.toJPEG(45)
        if (jpeg.byteLength > 192 * 1024) return unavailable
        data = jpeg.toString('base64')
      } else {
        data = object(await this.send(a, 'Page.captureScreenshot', { format: 'jpeg', quality: 45, captureBeyondViewport: false, clip })).data
      }
      if (typeof data !== 'string' || data.length > 256 * 1024 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/u.test(data)) return unavailable
      a.card.screenshot = { dataUrl: 'data:image/jpeg;base64,' + data, afterEvent }
      return this.reply(a)
    } catch { return this.active === a ? { ok: false, reason: 'unknown' } : expired }
    finally { a.busy = false }
  }

  /** Expire all references and release any debugger owned by this guest lease. */
  dispose(): void {
    this.disposed = true
    this.guest.off('did-start-navigation', this.navigated)
    this.end()
  }

  private async attach(url: string, origin: string): Promise<LocalDebugReply> {
    const a = new Attachment(url, origin)
    this.active = a
    try {
      this.guest.debugger.attach('1.3')
      a.owned = true
      this.guest.debugger.on('message', this.message)
      this.guest.debugger.on('detach', this.detached)
      const tree = object(await this.send(a, 'Page.getFrameTree'))
      const frame = object(object(tree.frameTree).frame)
      if (typeof frame.id !== 'string' || frame.url !== url.split('#')[0]) { this.end(); return expired }
      a.frame = frame.id
      const cap = a.card.capabilities
      cap.console = cap.errors = await this.enable(a, 'Runtime.enable')
      cap.network = await this.enable(a, 'Network.enable', { maxPostDataSize: 0, maxTotalBufferSize: 0, maxResourceBufferSize: 0 })
      cap.screenshot = await this.enable(a, 'Page.enable')
      cap.performance = await this.enable(a, 'Performance.enable')
      cap.sourceMap = cap.breakpoints = cap.pause = cap.console && await this.enable(a, 'Debugger.enable', { maxScriptsCacheSize: 131072 })
      return this.reply(a)
    } catch { if (this.active === a) { this.end(); return unavailable } return expired }
    finally { a.busy = false }
  }

  private async control(a: Attachment, request: Record<string, unknown>): Promise<LocalDebugReply> {
    a.busy = true
    try {
      switch (request.action) {
        case 'performance': {
          if (!a.card.capabilities.performance) return unavailable
          const { metrics } = object(await this.send(a, 'Performance.getMetrics'))
          const sample: NonNullable<LocalDebugCard['metrics']> = {}
          if (!Array.isArray(metrics)) return unavailable
          for (const item of metrics.slice(0, 128)) {
            const { name, value } = object(item)
            if ((name === 'Nodes' || name === 'LayoutCount' || name === 'ScriptDuration' || name === 'TaskDuration')
              && typeof value === 'number' && Number.isFinite(value) && value >= 0) sample[name] = value
          }
          a.card.metrics = sample
          break
        }
        case 'breakpoint': {
          if (!a.card.capabilities.breakpoints) return unavailable
          const location = a.sources.location(request.script, request.line)
          if (!location || a.breakpointId) return invalid
          const result = object(await this.send(a, 'Debugger.setBreakpoint', { location }))
          const actual = a.sources.position(object(result.actualLocation))
          if (typeof result.breakpointId !== 'string' || result.breakpointId.length > 128 || !actual) {
            this.end()
            return { ok: false, reason: 'unknown' }
          }
          a.breakpointId = result.breakpointId
          a.card.breakpoint = actual
          break
        }
        case 'removeBreakpoint':
          if (!a.breakpointId) return invalid
          await this.send(a, 'Debugger.removeBreakpoint', { breakpointId: a.breakpointId })
          delete a.breakpointId
          a.card.breakpoint = null
          break
        case 'pause':
        case 'resume':
          if (!a.card.capabilities.pause) return unavailable
          if ((request.action === 'pause') === Boolean(a.card.paused)) return invalid
          a.pauseRequested = request.action === 'pause'
          await this.send(a, a.pauseRequested ? 'Debugger.pause' : 'Debugger.resume')
          break
        default: return invalid
      }
      return this.reply(a)
    } catch {
      a.pauseRequested = false
      return this.active === a ? { ok: false, reason: 'unknown' } : expired
    } finally { a.busy = false }
  }

  private async enable(a: Attachment, method: string, params?: Record<string, unknown>): Promise<boolean> {
    try { await this.send(a, method, params); return true } catch { return false }
  }
  private async send(a: Attachment, method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (!this.current(a)) throw new Error('expired')
    return this.bounded(a, this.guest.debugger.sendCommand(method, params))
  }
  private async bounded<T>(a: Attachment, operation: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const value = await Promise.race([operation, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          if (this.active === a) this.end()
          reject(new Error('debug operation expired'))
        }, 5_000)
      })])
      if (!this.current(a)) throw new Error('expired')
      return value
    } finally { clearTimeout(timer) }
  }
  private reply(a: Attachment): LocalDebugReply {
    return this.current(a) ? { ok: true, card: structuredClone(a.card) } : expired
  }
  private current(a: Attachment): boolean {
    if (this.active !== a) return false
    if (!this.guest.isDestroyed() && !this.guest.isLoadingMainFrame() && this.guest.getURL() === a.url && this.allowed(a.url)) return true
    this.end()
    return false
  }
  private end(detach = true): void {
    const a = this.active
    delete this.active
    if (!a?.owned) return
    const wire = this.guest.debugger
    wire.off('message', this.message)
    wire.off('detach', this.detached)
    if (detach && !this.guest.isDestroyed() && wire.isAttached()) {
      try { wire.detach() } catch (error) {
        // A destroyed or externally detached Chromium target has already released the attachment.
        if (!this.guest.isDestroyed() && wire.isAttached()) throw error
      }
    }
  }
  private readonly navigated = (event: { isMainFrame: boolean }): void => { if (event.isMainFrame) this.end() }
  private readonly detached = (): void => { this.end(false) }
  private readonly message: Message = (_event, method, data, session) => {
    const a = this.active
    if (!a || session || !this.current(a)) return
    const p = object(data)
    if (method === 'Debugger.scriptParsed') {
      if (a.context > 0 && p.executionContextId === a.context) a.sources.record(p, a.card.origin)
    } else if (method === 'Debugger.paused') {
      const frame = Array.isArray(p.callFrames) ? object(p.callFrames[0]) : {}
      const position = a.sources.position(object(frame.location))
      const hit = a.breakpointId !== undefined && Array.isArray(p.hitBreakpoints) && p.hitBreakpoints.includes(a.breakpointId)
      const requested = a.pauseRequested || hit
      a.pauseRequested = false
      if (requested && position) a.card.paused = position
      else this.end()
    } else if (method === 'Debugger.resumed') {
      a.pauseRequested = false
      a.card.paused = null
    } else if (method === 'Runtime.executionContextCreated') {
      const context = object(p.context)
      const aux = object(context.auxData)
      if (aux.isDefault === true && aux.frameId === a.frame) a.context = integer(context.id, 2 ** 31)
    } else if (method === 'Runtime.consoleAPICalled' && a.context > 0 && p.executionContextId === a.context) {
      a.add({ kind: 'console', level: classified(p.type, levels, 'other'), arguments: Array.isArray(p.args) ? Math.min(p.args.length, 999) : 0 })
    } else if (method === 'Runtime.exceptionThrown') {
      const detail = object(p.exceptionDetails)
      if (a.context > 0 && detail.executionContextId === a.context) a.add({ kind: 'error',
        category: classified(object(detail.exception).className, errors, 'Error'), line: integer(detail.lineNumber, 1_000_000) + 1 })
    } else if (method === 'Network.requestWillBeSent' && p.frameId === a.frame && typeof p.requestId === 'string' && p.requestId.length <= 64) {
      if (a.pendingRequests.size >= 64) {
        const oldest = a.pendingRequests.keys().next()
        if (!oldest.done) a.pendingRequests.delete(oldest.value)
      }
      const url = object(p.request).url
      a.pendingRequests.set(p.requestId, { resource: classified(p.type, resources, 'Other'),
        site: typeof url === 'string' && localOrigin(url) === a.card.origin ? 'local' : 'external' })
    } else if (method === 'Network.loadingFailed' && typeof p.requestId === 'string') {
      const metadata = a.pendingRequests.get(p.requestId)
      a.pendingRequests.delete(p.requestId)
      if (metadata) a.add({ kind: 'network', status: 0, ...metadata })
    } else if (method === 'Network.responseReceived' && p.frameId === a.frame) {
      if (typeof p.requestId === 'string') a.pendingRequests.delete(p.requestId)
      const res = object(p.response)
      const origin = typeof res.url === 'string' ? localOrigin(res.url) : undefined
      a.add({ kind: 'network', status: integer(res.status, 599), resource: classified(p.type, resources, 'Other'), site: origin === a.card.origin ? 'local' : 'external' })
    }
  }
}
