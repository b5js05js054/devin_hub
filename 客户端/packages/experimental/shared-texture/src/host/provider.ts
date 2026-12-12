/** Optional Host provider over app-owned controls; claims own native hops but never close the app carrier. */
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { loadSharedTextureHop, type HopConnection } from './hop.ts'
import { SharedTexture, type SharedTextureCapabilities, type SharedTextureClaim, type SharedTextureNativeSink } from './service.ts'

interface DesktopCapabilities {
  supported: boolean
  pid: number
  reason?: string
  hop?: { addon: string }
  ingress?: { endpoint: string }
}
interface Connection { readonly desktop: DesktopCapabilities; readonly hop: HopConnection }
interface ClaimState {
  readonly lifetime: AbortController
  readonly signal: AbortSignal
  connection?: Connection
  connecting?: Promise<Connection>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseCapabilities(value: unknown): DesktopCapabilities {
  const invalid = (): never => { throw new Error('Invalid Desktop shared-texture capabilities') }
  if (!record(value)) return invalid()
  const { supported, reason, pid, hop, ingress } = value
  if (typeof supported !== 'boolean' || typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 1
    || (reason !== undefined && typeof reason !== 'string')) return invalid()
  let addon: string | undefined, endpoint: string | undefined
  if (hop !== undefined) {
    if (!record(hop) || typeof hop.addon !== 'string' || !isAbsolute(hop.addon)) return invalid()
    addon = hop.addon
  }
  if (ingress !== undefined) {
    if (!record(ingress) || typeof ingress.endpoint !== 'string' || ingress.endpoint.length === 0) return invalid()
    endpoint = ingress.endpoint
  }
  if (supported && (addon === undefined || endpoint === undefined)) return invalid()
  return { supported, pid, ...(reason === undefined ? {} : { reason }),
    ...(addon === undefined ? {} : { hop: { addon } }), ...(endpoint === undefined ? {} : { ingress: { endpoint } }) }
}

/** Exclusive claim provider; all pending operations stop at claim release, provider disposal, or carrier loss. */
export class DesktopSharedTexture extends SharedTexture {
  private readonly lifetime = new AbortController()
  private readonly transport: Context['desktopTextureTransport']
  private claimed: ClaimState | undefined

  /** @param ctx - Injected Desktop control scope; its disposal removes listeners and invalidates owned sinks. */
  constructor(ctx: Context) {
    super(ctx)
    this.transport = ctx.desktopTextureTransport
    ctx.effect(() => {
      const unsubscribe = this.transport.onDisconnect(() => { this.stop() })
      return () => { unsubscribe(); this.stop() }
    })
  }

  private stop(): void {
    if (this.lifetime.signal.aborted) return
    this.lifetime.abort(new Error('Desktop shared textures disconnected'))
    if (this.claimed !== undefined) {
      try { this.drop(this.claimed) } catch (error) { this.ctx.logger.warn(error) }
    }
  }

  override claim(): SharedTextureClaim {
    this.lifetime.signal.throwIfAborted()
    if (this.claimed !== undefined) throw new Error('Desktop shared textures are already claimed')
    const lifetime = new AbortController()
    const state: ClaimState = { lifetime, signal: AbortSignal.any([lifetime.signal, this.lifetime.signal]) }
    const release = this.ctx.effect(() => {
      this.claimed = state
      return () => {
        if (this.claimed === state) this.claimed = undefined
        lifetime.abort(new Error('Desktop shared-texture claim was released'))
        this.drop(state)
      }
    }, 'sharedTexture.claim()')
    return {
      capabilities: timeoutMs => this.capabilities(state, timeoutMs),
      nativeSink: timeoutMs => this.nativeSink(state, timeoutMs),
      adapterLuid: timeoutMs => this.adapterLuid(state, timeoutMs),
      release: () => { void release() },
    }
  }

  private drop(state: ClaimState): void {
    const connection = state.connection
    delete state.connection
    connection?.hop.close()
  }

  private async request(
    state: ClaimState, request: Parameters<Context['desktopTextureTransport']['request']>[0], timeoutMs: number,
  ): Promise<unknown> {
    state.signal.throwIfAborted()
    const aborted = Promise.withResolvers<never>()
    const onAbort = (): void => { aborted.reject(state.signal.reason) }
    state.signal.addEventListener('abort', onAbort, { once: true })
    try {
      const value = await Promise.race([this.transport.request(request, timeoutMs), aborted.promise])
      state.signal.throwIfAborted()
      return value
    } finally {
      state.signal.removeEventListener('abort', onAbort)
    }
  }

  private async query(state: ClaimState, timeoutMs: number): Promise<DesktopCapabilities> {
    try {
      return parseCapabilities(await this.request(state, { op: 'capabilities' }, timeoutMs))
    } catch (error) {
      this.drop(state)
      throw error
    }
  }

  private async capabilities(state: ClaimState, timeoutMs: number): Promise<SharedTextureCapabilities> {
    const desktop = await this.query(state, timeoutMs)
    const previous = state.connection?.desktop
    if (!desktop.supported || (previous !== undefined && (previous.pid !== desktop.pid
      || previous.hop?.addon !== desktop.hop?.addon || previous.ingress?.endpoint !== desktop.ingress?.endpoint))) this.drop(state)
    return { supported: desktop.supported, ...(desktop.reason === undefined
      ? desktop.supported ? {} : { reason: 'unsupported' } : { reason: desktop.reason }) }
  }

  private async nativeSink(state: ClaimState, timeoutMs: number): Promise<SharedTextureNativeSink> {
    state.signal.throwIfAborted()
    if (state.connection !== undefined) return state.connection.hop.sink
    let connecting = state.connecting
    if (connecting === undefined) {
      connecting = this.connect(state, timeoutMs)
      state.connecting = connecting
    }
    try {
      const connection = await connecting
      state.signal.throwIfAborted()
      return connection.hop.sink
    } finally {
      if (state.connecting === connecting) delete state.connecting
    }
  }

  private async connect(state: ClaimState, timeoutMs: number): Promise<Connection> {
    const desktop = await this.query(state, timeoutMs)
    state.signal.throwIfAborted()
    if (!desktop.supported) throw new Error(`Desktop shared textures are unavailable: ${desktop.reason ?? 'unsupported'}`)
    if (desktop.hop === undefined || desktop.ingress === undefined) throw new Error('Desktop shared-texture native payload is unavailable')
    let connection: Connection | undefined = undefined
    const hop = loadSharedTextureHop(desktop.hop.addon).connect(desktop.ingress.endpoint, () => {
      if (connection !== undefined && state.connection === connection) delete state.connection
    })
    connection = { desktop, hop }
    state.connection = connection
    return connection
  }

  private async adapterLuid(state: ClaimState, timeoutMs: number): Promise<string | null> {
    state.signal.throwIfAborted()
    if (process.platform !== 'win32') return null
    const value = await this.request(state, { op: 'adapter-luid', timeoutMs }, timeoutMs)
    if (value !== null && (typeof value !== 'string' || !/^[0-9a-f]{1,8}:[0-9a-f]{1,8}$/u.test(value)))
      throw new Error('Invalid Desktop shared-texture adapter')
    return value
  }
}
